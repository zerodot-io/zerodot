// SPDX-License-Identifier: AGPL-3.0-only
import { toItems } from "../items";
import { ambientVariable, inputMember, type Memo, NodeEntry } from "./ambient";
import { BUDGET, ExpressionBudget } from "./budget";
import { BudgetError, ExpressionError } from "./errors";
import { stringMethods } from "./extensions/string";
import { isDate, isDateTime, type Method, stringify, toList } from "./extensions/util";
import { ToolInput } from "./from-ai";
import { GLOBALS, UNAVAILABLE } from "./globals";
import {
  BLOCKED_KEYS,
  type Ctx,
  HostFunction,
  isDataObject,
  isPlainObject,
  MAX_SIZE,
  Namespace,
  Tainted,
  untainted,
} from "./host";
import { readMember } from "./members";
import type { FnNode, Node, ObjectProp, Pattern, Stmt } from "./parser";
import { toData } from "./sanitize";

/** The most interpreter steps of one expression. */
export const MAX_STEPS = 1_000_000;
/** The most nested calls of functions in one expression. */
const MAX_CALL_DEPTH = 120;
const MAX_TEXT = 50_000_000;
/** The most memory, in bytes, that one expression may make. It is an estimate. */
const MAX_BYTES = 50_000_000;

export type ExpressionOptions = {
  /** The most time of one evaluation, in milliseconds. Default 1000. */
  deadlineMs?: number;
  /** The most steps of one evaluation. Default 1,000,000. */
  maxSteps?: number;
  /** Called with each text that an encoder makes from a credential value, so it can be masked. */
  onSecret?: (value: string) => void;
  /** A budget that many evaluations share. Default: the one in the scope, if there is one. */
  budget?: ExpressionBudget;
};

const defaults: Required<Pick<ExpressionOptions, "deadlineMs" | "maxSteps">> = {
  deadlineMs: 1000,
  maxSteps: MAX_STEPS,
};

/** Changes the default limits of all evaluations. */
export function configureExpressions(options: ExpressionOptions): void {
  Object.assign(defaults, options);
}

/** The functions that may take a credential value. */
const ENCODERS = new Set(["btoa", "encodeURIComponent", "encodeURI"]);

/** Ends an optional chain such as `a?.b.c` when `a` is empty. */
const SHORT = Symbol("short");

/** A value that the expression threw with `throw`. */
class Thrown {
  constructor(readonly value: unknown) {}
}

type Completion =
  | { type: "return"; value: unknown }
  | { type: "break"; label?: string }
  | { type: "continue"; label?: string };

type Binding = { value: unknown; kind: "let" | "const" | "var" };

class Env {
  private readonly vars = new Map<string, Binding>();
  constructor(
    readonly parent: Env | null,
    readonly isFunction = false,
  ) {}

  find(name: string): Binding | undefined {
    for (let env: Env | null = this; env; env = env.parent) {
      const found = env.vars.get(name);
      if (found) return found;
    }
    return undefined;
  }

  declare(name: string, value: unknown, kind: Binding["kind"]) {
    let env: Env = this;
    if (kind === "var") {
      while (!env.isFunction && env.parent) env = env.parent;
    }
    env.vars.set(name, { value, kind });
  }

  copyTo(target: Env) {
    for (const [name, binding] of this.vars) target.vars.set(name, { ...binding });
  }
}

type Native = (...args: unknown[]) => unknown;

/** The functions that an expression made, and the evaluation that owns each one. */
const FUNCTION_OWNER = new WeakMap<object, Interpreter>();

const COMPOUND: Record<string, string> = {
  "+=": "+",
  "-=": "-",
  "*=": "*",
  "/=": "/",
  "%=": "%",
  "**=": "**",
  "<<=": "<<",
  ">>=": ">>",
  ">>>=": ">>>",
  "&=": "&",
  "|=": "|",
  "^=": "^",
};

function binaryOp(op: string, left: unknown, right: unknown): unknown {
  const l = left as number;
  const r = right as number;
  switch (op) {
    case "==":
      // biome-ignore lint/suspicious/noDoubleEquals: the expression language has JavaScript rules
      return left == right;
    case "!=":
      // biome-ignore lint/suspicious/noDoubleEquals: the expression language has JavaScript rules
      return left != right;
    case "===":
      return left === right;
    case "!==":
      return left !== right;
    case "<":
      return l < r;
    case "<=":
      return l <= r;
    case ">":
      return l > r;
    case ">=":
      return l >= r;
    case "-":
      return l - r;
    case "*":
      return l * r;
    case "/":
      return l / r;
    case "%":
      return l % r;
    case "**":
      return l ** r;
    case "&":
      return l & r;
    case "|":
      return l | r;
    case "^":
      return l ^ r;
    case "<<":
      return l << r;
    case ">>":
      return l >> r;
    case ">>>":
      return l >>> r;
    default:
      throw new ExpressionError(`Unknown operator "${op}"`);
  }
}

export class Interpreter implements Ctx {
  private steps = 0;
  private depth = 0;
  private bytes = 0;
  private readonly made = new WeakSet<object>();
  private readonly root = new Env(null, true);
  private readonly memo: Memo = new Map();
  private readonly deadlineAt: number;
  private readonly maxSteps: number;
  private readonly onSecret: ((value: string) => void) | undefined;
  private readonly shared: ExpressionBudget | undefined;

  constructor(
    readonly scope: Record<string, unknown>,
    options: ExpressionOptions = {},
  ) {
    this.deadlineAt = Date.now() + (options.deadlineMs ?? defaults.deadlineMs);
    this.maxSteps = options.maxSteps ?? defaults.maxSteps;
    this.onSecret = options.onSecret;
    const fromScope = (scope as Record<symbol, unknown>)[BUDGET];
    this.shared = options.budget ?? (fromScope instanceof ExpressionBudget ? fromScope : undefined);
  }

  // ---- Ctx

  own<T>(value: T): T {
    if (value !== null && typeof value === "object") this.made.add(value);
    return value;
  }

  ownDeep<T>(value: T): T {
    const stack: unknown[] = [value];
    let count = 0;
    while (stack.length > 0) {
      const current = stack.pop();
      if (current === null || typeof current !== "object" || this.made.has(current)) continue;
      if (++count > MAX_SIZE) throw new ExpressionError("The data is too big");
      this.made.add(current);
      for (const inner of Object.values(current)) stack.push(inner);
    }
    return value;
  }

  isOwned(value: object): boolean {
    return this.made.has(value);
  }

  call(fn: unknown, args: unknown[]): unknown {
    return this.callValue(fn, args, "function");
  }

  callable(fn: unknown): unknown {
    if (fn instanceof HostFunction) {
      const wrapper = (...args: unknown[]) => fn.impl(args, this);
      FUNCTION_OWNER.set(wrapper, this);
      return wrapper;
    }
    if (fn instanceof Namespace && fn.behavior.call) {
      const call = fn.behavior.call;
      const wrapper = (...args: unknown[]) => call(args, this);
      FUNCTION_OWNER.set(wrapper, this);
      return wrapper;
    }
    if (typeof fn === "function" && FUNCTION_OWNER.get(fn) === this) return fn;
    throw new ExpressionError("This is not a function");
  }

  charge(items: number): void {
    this.steps += items;
    if (this.steps > this.maxSteps) throw new BudgetError("Expression took too long");
    const shared = this.shared;
    if (shared) {
      shared.steps += items;
      if (shared.steps > shared.maxSteps) throw new BudgetError("Expression took too long");
    }
    if (
      items >= 16 &&
      (Date.now() > this.deadlineAt || (shared !== undefined && Date.now() > shared.deadlineAt))
    ) {
      throw new BudgetError("Expression took too long");
    }
  }

  alloc(bytes: number): void {
    this.bytes += bytes;
    if (this.bytes > MAX_BYTES) throw new BudgetError("The expression uses too much memory");
    if (this.shared) {
      this.shared.bytes += bytes;
      if (this.shared.bytes > this.shared.maxBytes) {
        throw new BudgetError("The expression uses too much memory");
      }
    }
  }

  // ---- entry

  run(node: Node): unknown {
    try {
      const value = this.evalExpr(node, this.root);
      return toData(value === SHORT ? undefined : value, "unwrap", "result", (n) => this.charge(n));
    } catch (error) {
      throw this.normalize(error);
    }
  }

  private normalize(error: unknown): ExpressionError {
    if (error instanceof ExpressionError) return error;
    if (error instanceof Thrown) {
      const value = error.value;
      return new ExpressionError(
        value instanceof Error ? value.message : stringify(value instanceof Tainted ? "" : value),
      );
    }
    if (error instanceof RangeError && /call stack/i.test(error.message)) {
      return new ExpressionError("The expression is nested too deep");
    }
    return new ExpressionError(error instanceof Error ? error.message : String(error));
  }

  private tick() {
    if (++this.steps > this.maxSteps) throw new BudgetError("Expression took too long");
    const shared = this.shared;
    if (shared) {
      if (++shared.steps > shared.maxSteps) throw new BudgetError("Expression took too long");
    }
    if (
      (this.steps & 127) === 0 &&
      (Date.now() > this.deadlineAt || (shared !== undefined && Date.now() > shared.deadlineAt))
    ) {
      throw new BudgetError("Expression took too long");
    }
  }

  // ---- values

  private lookup(name: string, env: Env, soft = false): unknown {
    const local = env.find(name);
    if (local) return local.value;
    if (Object.hasOwn(this.scope, name)) return this.scope[name];
    if (UNAVAILABLE.has(name)) throw new ExpressionError(`${name} is not available`);
    const ambient = ambientVariable(name, this.scope, this.memo);
    if (ambient) return ambient.value;
    if (Object.hasOwn(GLOBALS, name)) return GLOBALS[name];
    // A name with "$" can come from a node package, so it is empty. Other names are a mistake.
    if (soft || name.startsWith("$")) return undefined;
    throw new ExpressionError(`"${name}" is not defined`);
  }

  /** The result of an encoder on a credential value. It is still a secret, and is reported. */
  private encoded(text: unknown): Tainted {
    const out = String(text);
    this.onSecret?.(out);
    return new Tainted(out);
  }

  private callValue(fn: unknown, args: unknown[], label: string): unknown {
    // A few encoders may take a credential value. Their result stays a secret.
    if (
      fn instanceof HostFunction &&
      ENCODERS.has(fn.name) &&
      args.length === 1 &&
      args[0] instanceof Tainted
    ) {
      try {
        return this.encoded(fn.impl([args[0].value], this));
      } catch (error) {
        throw this.hostError(error);
      }
    }
    for (const arg of args) untainted(arg);
    try {
      if (fn instanceof HostFunction) {
        const result = fn.impl(args, this);
        const size = (typeof result === "string" || Array.isArray(result) ? result.length : 0) >> 6;
        if (size > 0) this.charge(size);
        return result;
      }
      if (typeof fn === "function") {
        if (FUNCTION_OWNER.get(fn) !== this) {
          throw new ExpressionError(`${label} is not a function`);
        }
        return Reflect.apply(fn as Native, undefined, args);
      }
      if (fn instanceof Namespace && fn.behavior.call) return fn.behavior.call(args, this);
    } catch (error) {
      throw this.hostError(error);
    }
    throw new ExpressionError(`${label} is not a function`);
  }

  /** An error of a host function. Errors of the expression itself pass as they are. */
  private hostError(error: unknown): unknown {
    if (error instanceof ExpressionError || error instanceof Thrown) return error;
    return new ExpressionError(error instanceof Error ? error.message : String(error));
  }

  private makeFunction(node: FnNode, env: Env): Native {
    const fn: Native = (...args: unknown[]) => this.invoke(node, env, args);
    FUNCTION_OWNER.set(fn, this);
    return fn;
  }

  private invoke(node: FnNode, closure: Env, args: unknown[]): unknown {
    if (this.depth >= MAX_CALL_DEPTH) {
      throw new BudgetError("The expression calls functions too deep");
    }
    this.depth++;
    try {
      const env = new Env(closure, true);
      node.params.forEach((param, index) => {
        this.bind(param, args[index], env, "let");
      });
      if (node.rest) this.bind(node.rest, this.own(args.slice(node.params.length)), env, "let");
      // A credential value cannot leave a function.
      if (node.exprBody) return untainted(this.evalExpr(node.body as Node, env));
      const completion = this.execBlock(node.body as Stmt[], env);
      return completion?.type === "return" ? untainted(completion.value) : undefined;
    } finally {
      this.depth--;
    }
  }

  private listOf(value: unknown): unknown[] {
    untainted(value);
    return toList(value, "iterable");
  }

  // ---- patterns

  /** Sets the names of a pattern. `kind` is a declaration, `null` is an assignment. */
  private bind(pattern: Pattern, value: unknown, env: Env, kind: Binding["kind"] | null) {
    switch (pattern.type) {
      case "id":
        if (kind) env.declare(pattern.name, value, kind);
        else this.assignName(pattern.name, value, env);
        return;
      case "default":
        this.bind(
          pattern.target,
          value === undefined ? this.evalExpr(pattern.value, env) : value,
          env,
          kind,
        );
        return;
      case "target":
        this.assignTarget(pattern.node, value, env);
        return;
      case "array": {
        const items = this.listOf(value);
        pattern.elements.forEach((element, index) => {
          if (element) this.bind(element, items[index], env, kind);
        });
        if (pattern.rest) {
          this.bind(pattern.rest, this.own(items.slice(pattern.elements.length)), env, kind);
        }
        return;
      }
      case "object": {
        untainted(value);
        if (value === null || value === undefined) {
          throw new ExpressionError(`Cannot read properties of ${String(value)}`);
        }
        const used = new Set<string>();
        for (const prop of pattern.props) {
          const key = this.propertyName(this.evalExpr(prop.key, env));
          used.add(key);
          this.bind(prop.value, readMember(this, value, key, key), env, kind);
        }
        if (pattern.rest) {
          const rest: Record<string, unknown> = {};
          if (isDataObject(value)) {
            for (const [key, item] of Object.entries(value)) {
              if (!used.has(key)) this.defineKey(rest, key, item);
            }
          }
          this.bind(pattern.rest, this.own(rest), env, kind);
        }
        return;
      }
    }
  }

  private assignName(name: string, value: unknown, env: Env) {
    const binding = env.find(name);
    if (!binding)
      throw new ExpressionError(`"${name}" is not defined. Declare it with let or const`);
    if (binding.kind === "const")
      throw new ExpressionError(`Cannot change "${name}": it is a constant`);
    binding.value = value;
  }

  private propertyName(key: unknown): string {
    untainted(key);
    if (typeof key !== "string" && typeof key !== "number") {
      throw new ExpressionError("A key must be a string or a number");
    }
    const name = String(key);
    if (BLOCKED_KEYS.has(name)) throw new ExpressionError(`Key "${name}" is not allowed`);
    return name;
  }

  private defineKey(target: object, key: string, value: unknown) {
    Object.defineProperty(target, key, {
      value,
      writable: true,
      enumerable: true,
      configurable: true,
    });
  }

  private assignTarget(target: Node, value: unknown, env: Env) {
    if (target.type === "id") return this.assignName(target.name, value, env);
    if (target.type !== "member") throw new ExpressionError("Cannot assign to this");
    const object = this.evalExpr(target.object, env);
    const key = this.propertyName(this.evalExpr(target.key, env));
    this.writeMember(object, key, value);
  }

  /** A place that can be read and written. Its object and key are worked out once. */
  private reference(target: Node, env: Env): { get(): unknown; set(value: unknown): void } {
    if (target.type === "id") {
      return {
        get: () => this.lookup(target.name, env),
        set: (value) => this.assignName(target.name, value, env),
      };
    }
    if (target.type !== "member") throw new ExpressionError("Cannot assign to this");
    const object = this.evalExpr(target.object, env);
    const key = this.propertyName(this.evalExpr(target.key, env));
    return {
      get: () => readMember(this, object, key, target.label),
      set: (value) => this.writeMember(object, key, value),
    };
  }

  private writeMember(object: unknown, key: string, value: unknown) {
    untainted(value);
    if (!isDataObject(object) || !this.made.has(object)) {
      throw new ExpressionError(
        "Cannot change data of the workflow. Make a copy first, for example { ...value }",
      );
    }
    if (Array.isArray(object)) {
      if (key === "length" && (typeof value !== "number" || value > MAX_SIZE)) {
        throw new ExpressionError("The list is too long");
      }
      const index = /^(?:0|[1-9][0-9]*)$/.test(key) ? Number(key) : -1;
      if (index > MAX_SIZE) throw new ExpressionError("The list is too long");
      if (key !== "length" && index < 0)
        throw new ExpressionError("A list takes only numbers as keys");
    }
    this.defineKey(object, key, value);
  }

  // ---- expressions

  evalExpr(node: Node, env: Env): unknown {
    this.tick();
    switch (node.type) {
      case "lit":
        return node.value;
      case "template": {
        let out = node.quasis[0] ?? "";
        let tainted = false;
        node.exprs.forEach((expr, index) => {
          const value = this.evalExpr(expr, env);
          if (value instanceof Tainted) tainted = true;
          out +=
            stringify(value instanceof Tainted ? value.value : value) +
            (node.quasis[index + 1] ?? "");
          if (out.length > MAX_TEXT) throw new ExpressionError("The text is too long");
        });
        this.alloc(out.length * 2);
        return tainted ? new Tainted(out) : out;
      }
      case "regex":
        return this.own(this.newRegExp(node.pattern, node.flags));
      case "id":
        return this.lookup(node.name, env);
      case "array": {
        const out: unknown[] = [];
        for (const element of node.elements) {
          if (element.type === "spread") {
            for (const item of this.listOf(this.evalExpr(element.arg, env))) out.push(item);
            if (out.length > MAX_SIZE) throw new ExpressionError("The list is too long");
          } else out.push(untainted(this.evalExpr(element, env)));
        }
        this.alloc(out.length * 8);
        return this.own(out);
      }
      case "object":
        return this.own(this.objectLiteral(node.props, env));
      case "fn": {
        if (node.name && !node.arrow) {
          // A named function expression can call itself by its name.
          const inner = new Env(env);
          const self = this.makeFunction(node, inner);
          inner.declare(node.name, self, "let");
          return self;
        }
        return this.makeFunction(node, env);
      }
      case "chain": {
        const value = this.evalExpr(node.expr, env);
        return value === SHORT ? undefined : value;
      }
      case "member":
        return this.evalMember(node, env, false);
      case "call": {
        const callee =
          node.callee.type === "member"
            ? this.evalMember(node.callee, env, true)
            : this.evalExpr(node.callee, env);
        if (callee === SHORT) return SHORT;
        if (node.optional && (callee === null || callee === undefined)) return SHORT;
        const args = this.evalArgs(node.args, env);
        return this.callValue(callee, args, this.describeCallee(node.callee));
      }
      case "new": {
        const callee = this.evalExpr(node.callee, env);
        const args = this.evalArgs(node.args, env);
        for (const arg of args) untainted(arg);
        if (!(callee instanceof Namespace) || !callee.behavior.construct) {
          throw new ExpressionError(
            `${this.describeCallee(node.callee)} cannot be used with "new"`,
          );
        }
        try {
          return callee.behavior.construct(args, this);
        } catch (error) {
          throw this.hostError(error);
        }
      }
      case "spread":
        throw new ExpressionError("Unexpected spread");
      case "unary":
        return this.unary(node, env);
      case "update": {
        const ref = this.reference(node.target, env);
        const old = Number(untainted(ref.get()));
        const next = node.op === "++" ? old + 1 : old - 1;
        ref.set(next);
        return node.prefix ? next : old;
      }
      case "binary": {
        const left = this.evalExpr(node.left, env);
        const right = this.evalExpr(node.right, env);
        return this.applyBinary(node.op, left, right);
      }
      case "logical": {
        const left = this.evalExpr(node.left, env);
        if (node.op === "&&") return left ? this.evalExpr(node.right, env) : left;
        if (node.op === "||") return left ? left : this.evalExpr(node.right, env);
        return left ?? this.evalExpr(node.right, env);
      }
      case "assign":
        return this.assign(node, env);
      case "cond":
        return this.evalExpr(node.test, env)
          ? this.evalExpr(node.yes, env)
          : this.evalExpr(node.no, env);
      case "seq": {
        let last: unknown;
        for (const item of node.items) last = this.evalExpr(item, env);
        return last;
      }
      case "fromAI": {
        const input = this.scope.$fromAI;
        if (!(input instanceof ToolInput)) {
          throw new ExpressionError("$fromAI works only when the node runs as a tool");
        }
        if (!Object.hasOwn(input.values, node.key)) {
          if (node.defaultValue !== undefined) return node.defaultValue;
          throw new ExpressionError(`The model did not give "${node.key}"`);
        }
        return input.values[node.key];
      }
    }
  }

  private newRegExp(pattern: string, flags: string) {
    const make = GLOBALS.RegExp as Namespace;
    const construct = make.behavior.construct;
    if (!construct) throw new ExpressionError("RegExp is not available");
    return construct([pattern, flags], this);
  }

  private evalMember(node: Extract<Node, { type: "member" }>, env: Env, calling: boolean): unknown {
    const object = this.evalExpr(node.object, env);
    if (object === SHORT) return SHORT;
    if (node.optional && (object === null || object === undefined)) return SHORT;
    const key = this.evalExpr(node.key, env);
    if (object instanceof Tainted && (key === "base64Encode" || key === "urlEncode")) {
      const method = stringMethods[key as string] as Method<string>;
      return new HostFunction(key as string, (args) => {
        for (const arg of args) untainted(arg);
        return this.encoded(method(stringify(object.value), args, this));
      });
    }
    if (node.object.type === "id" && node.object.name === "$input" && !env.find("$input")) {
      // `$input.all()` and the like. A data key with the same name is read when it is not called.
      if (typeof key === "string") {
        const special = inputMember(this.scope, key, calling);
        if (special) return special.value;
      }
    }
    if (
      key === "json" &&
      node.object.type === "member" &&
      node.object.object.type === "id" &&
      node.object.object.name === "$node" &&
      isPlainObject(object) &&
      Object.hasOwn(object, "data") &&
      !Object.hasOwn(object, "json")
    ) {
      // `$node["Name"].json` is the first item of the data of that node.
      return toItems(object.data)[0];
    }
    return readMember(this, object, key, node.label);
  }

  private describeCallee(node: Node): string {
    if (node.type === "id") return `"${node.name}"`;
    if (node.type === "member") return `"${node.label}"`;
    return "This";
  }

  private evalArgs(args: Node[], env: Env): unknown[] {
    const out: unknown[] = [];
    for (const arg of args) {
      if (arg.type === "spread") {
        for (const item of this.listOf(this.evalExpr(arg.arg, env))) out.push(item);
      } else out.push(this.evalExpr(arg, env));
    }
    return out;
  }

  private objectLiteral(props: ObjectProp[], env: Env): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const prop of props) {
      if (prop.kind === "spread") {
        const source = untainted(this.evalExpr(prop.arg, env));
        if (source === null || source === undefined) continue;
        if (typeof source === "string") {
          Array.from(source).forEach((c, i) => {
            this.defineKey(out, String(i), c);
          });
        } else if (source instanceof NodeEntry) {
          this.defineKey(out, "data", source.data);
        } else if (isDataObject(source)) {
          for (const [k, v] of Object.entries(source)) this.defineKey(out, k, v);
        }
        continue;
      }
      const key = this.propertyName(this.evalExpr(prop.key, env));
      this.defineKey(out, key, untainted(this.evalExpr(prop.value, env)));
    }
    this.alloc(Object.keys(out).length * 32);
    return out;
  }

  private unary(node: Extract<Node, { type: "unary" }>, env: Env): unknown {
    if (node.op === "typeof") {
      const value =
        node.arg.type === "id"
          ? this.lookup(node.arg.name, env, true)
          : this.evalExpr(node.arg, env);
      untainted(value);
      if (value instanceof HostFunction) return "function";
      if (value instanceof Namespace) {
        return value.behavior.call || value.behavior.construct ? "function" : "object";
      }
      return typeof value;
    }
    if (node.op === "delete") {
      if (node.arg.type !== "member") return true;
      const object = this.evalExpr(node.arg.object, env);
      const key = this.propertyName(this.evalExpr(node.arg.key, env));
      if (!isDataObject(object) || !this.made.has(object)) {
        throw new ExpressionError("Cannot change data of the workflow. Make a copy first");
      }
      return Reflect.deleteProperty(object, key);
    }
    const value = untainted(this.evalExpr(node.arg, env));
    switch (node.op) {
      case "!":
        return !value;
      case "-":
        return -(value as number);
      case "+":
        return +(value as number);
      case "~":
        return ~(value as number);
      case "void":
        return undefined;
      default:
        throw new ExpressionError(`Unknown operator "${node.op}"`);
    }
  }

  private applyBinary(op: string, left: unknown, right: unknown): unknown {
    if (op === "+") {
      if (left instanceof Tainted || right instanceof Tainted) {
        // A secret joined with text is still a secret.
        const text = `${stringify(left instanceof Tainted ? left.value : left)}${stringify(right instanceof Tainted ? right.value : right)}`;
        if (text.length > MAX_TEXT) throw new ExpressionError("The text is too long");
        this.alloc(text.length * 2);
        return new Tainted(text);
      }
      if (typeof left === "string" || typeof right === "string") {
        const text = `${stringify(left)}${stringify(right)}`;
        if (text.length > MAX_TEXT) throw new ExpressionError("The text is too long");
        this.alloc(text.length * 2);
        return text;
      }
      if ((isDateTime(left) || isDate(left)) && (isDateTime(right) || isDate(right))) {
        return (left as unknown as number) + (right as unknown as number);
      }
      return (left as number) + (right as number);
    }
    untainted(left);
    untainted(right);
    switch (op) {
      case "in": {
        if (right === null || typeof right !== "object") {
          throw new ExpressionError('"in" needs a list or an object on the right');
        }
        if (right instanceof Map || right instanceof Set) return right.has(left);
        return isDataObject(right) && Object.hasOwn(right, this.propertyName(left));
      }
      case "instanceof": {
        if (!(right instanceof Namespace) || !right.behavior.instanceOf) {
          throw new ExpressionError(
            '"instanceof" works with Date, DateTime, Array, Object, RegExp, Map, Set and Error',
          );
        }
        return right.behavior.instanceOf(left);
      }
      default:
        return binaryOp(op, left, right);
    }
  }

  private assign(node: Extract<Node, { type: "assign" }>, env: Env): unknown {
    if (node.op === "=") {
      const value = this.evalExpr(node.value, env);
      this.bind(node.target, value, env, null);
      return value;
    }
    const target =
      node.target.type === "id"
        ? ({ type: "id", name: node.target.name } as const)
        : node.target.type === "target"
          ? node.target.node
          : undefined;
    if (!target) throw new ExpressionError("Cannot assign to this");
    // The object and the key of the target are worked out once.
    const ref = this.reference(target, env);
    const current = ref.get();
    let value: unknown;
    switch (node.op) {
      case "&&=":
        if (!current) return current;
        value = this.evalExpr(node.value, env);
        break;
      case "||=":
        if (current) return current;
        value = this.evalExpr(node.value, env);
        break;
      case "??=":
        if (current !== null && current !== undefined) return current;
        value = this.evalExpr(node.value, env);
        break;
      default:
        value = this.applyBinary(
          COMPOUND[node.op] as string,
          current,
          this.evalExpr(node.value, env),
        );
    }
    ref.set(value);
    return value;
  }

  // ---- statements

  private execBlock(body: Stmt[], parent: Env, fresh = false): Completion | undefined {
    const env = fresh ? new Env(parent) : parent;
    // A function declaration works before its line.
    for (const stmt of body) {
      if (stmt.type === "fn") env.declare(stmt.name, this.makeFunction(stmt.fn, env), "let");
    }
    for (const stmt of body) {
      const completion = this.exec(stmt, env);
      if (completion) return completion;
    }
    return undefined;
  }

  /** What a loop does after one pass of its body. */
  private control(
    completion: Completion | undefined,
    labels: string[],
  ): "next" | "stop" | Completion {
    if (!completion) return "next";
    if (completion.type === "return") return completion;
    if (completion.label !== undefined && !labels.includes(completion.label)) return completion;
    return completion.type === "break" ? "stop" : "next";
  }

  private exec(stmt: Stmt, env: Env, labels: string[] = []): Completion | undefined {
    this.tick();
    switch (stmt.type) {
      case "expr":
        this.evalExpr(stmt.expr, env);
        return undefined;
      case "empty":
      case "fn":
        return undefined;
      case "var":
        for (const decl of stmt.decls) {
          const value = decl.init ? this.evalExpr(decl.init, env) : undefined;
          if (
            !decl.init &&
            stmt.kind === "var" &&
            decl.target.type === "id" &&
            env.find(decl.target.name)
          ) {
            continue;
          }
          this.bind(decl.target, value, env, stmt.kind);
        }
        return undefined;
      case "return":
        return { type: "return", value: stmt.arg ? this.evalExpr(stmt.arg, env) : undefined };
      case "if":
        if (this.evalExpr(stmt.test, env)) return this.exec(stmt.yes, env);
        return stmt.no ? this.exec(stmt.no, env) : undefined;
      case "block":
        return this.execBlock(stmt.body, env, true);
      case "break":
        return { type: "break", ...(stmt.label ? { label: stmt.label } : {}) };
      case "continue":
        return { type: "continue", ...(stmt.label ? { label: stmt.label } : {}) };
      case "throw":
        throw new Thrown(untainted(this.evalExpr(stmt.arg, env)));
      case "labeled": {
        const completion = this.exec(stmt.body, env, [...labels, stmt.label]);
        if (completion?.type === "break" && completion.label === stmt.label) return undefined;
        return completion;
      }
      case "switch":
        return this.execSwitch(stmt, env);
      case "while": {
        while (this.evalExpr(stmt.test, env)) {
          this.tick();
          const next = this.control(this.exec(stmt.body, env), labels);
          if (next === "stop") break;
          if (typeof next === "object") return next;
        }
        return undefined;
      }
      case "dowhile": {
        do {
          this.tick();
          const next = this.control(this.exec(stmt.body, env), labels);
          if (next === "stop") break;
          if (typeof next === "object") return next;
        } while (this.evalExpr(stmt.test, env));
        return undefined;
      }
      case "for":
        return this.execFor(stmt, env, labels);
      case "forof":
      case "forin": {
        const right = this.evalExpr(stmt.right, env);
        let items: unknown[];
        if (stmt.type === "forof") items = this.listOf(right);
        else {
          untainted(right);
          items = isDataObject(right) || typeof right === "string" ? dataKeysOf(right) : [];
        }
        for (const item of items) {
          this.tick();
          const inner = new Env(env);
          this.bind(stmt.target, item, inner, stmt.kind);
          const next = this.control(this.exec(stmt.body, inner), labels);
          if (next === "stop") break;
          if (typeof next === "object") return next;
        }
        return undefined;
      }
      case "try":
        return this.execTry(stmt, env);
    }
  }

  private execSwitch(stmt: Extract<Stmt, { type: "switch" }>, env: Env): Completion | undefined {
    const value = untainted(this.evalExpr(stmt.disc, env));
    const inner = new Env(env);
    let start = stmt.cases.findIndex(
      (c) => c.test !== undefined && this.evalExpr(c.test, inner) === value,
    );
    if (start === -1) start = stmt.cases.findIndex((c) => c.test === undefined);
    if (start === -1) return undefined;
    for (const c of stmt.cases.slice(start)) {
      for (const s of c.body) {
        const completion = this.exec(s, inner);
        if (completion?.type === "break" && completion.label === undefined) return undefined;
        if (completion) return completion;
      }
    }
    return undefined;
  }

  private execFor(
    stmt: Extract<Stmt, { type: "for" }>,
    env: Env,
    labels: string[],
  ): Completion | undefined {
    let current = new Env(env);
    if (stmt.init) this.exec(stmt.init, current);
    for (;;) {
      this.tick();
      if (stmt.test && !this.evalExpr(stmt.test, current)) break;
      const next = this.control(this.exec(stmt.body, new Env(current)), labels);
      if (next === "stop") break;
      if (typeof next === "object") return next;
      // Each pass has its own copy of the loop names, so a function made in it keeps its value.
      const copy = new Env(env);
      current.copyTo(copy);
      current = copy;
      if (stmt.update) this.evalExpr(stmt.update, current);
    }
    return undefined;
  }

  private execTry(stmt: Extract<Stmt, { type: "try" }>, env: Env): Completion | undefined {
    let completion: Completion | undefined;
    let pending: { error: unknown } | undefined;
    try {
      completion = this.execBlock(stmt.block, env, true);
    } catch (error) {
      if (stmt.handler && !(error instanceof BudgetError)) {
        try {
          const inner = new Env(env);
          if (stmt.param) this.bind(stmt.param, this.caught(error), inner, "let");
          completion = this.execBlock(stmt.handler, inner, true);
        } catch (second) {
          pending = { error: second };
        }
      } else pending = { error };
    }
    if (stmt.finalizer) {
      const after = this.execBlock(stmt.finalizer, env, true);
      // A `return`, `break` or `continue` in `finally` replaces the result and drops an error.
      // The step budget and the time limit cannot be dropped.
      if (after && !(pending?.error instanceof BudgetError)) return after;
    }
    if (pending) throw pending.error;
    return completion;
  }

  private caught(error: unknown): unknown {
    if (error instanceof Thrown) return error.value;
    return this.own(new Error(this.normalize(error).detail));
  }
}

function dataKeysOf(value: unknown): string[] {
  if (typeof value === "string") return Array.from(value, (_, i) => String(i));
  return isDataObject(value) ? Object.keys(value) : [];
}
