// SPDX-License-Identifier: AGPL-3.0-only
import { ExpressionError } from "./errors";
import { type Token, tokenize } from "./tokenizer";

export type Pattern =
  | { type: "id"; name: string }
  | { type: "array"; elements: (Pattern | null)[]; rest?: Pattern }
  | { type: "object"; props: { key: Node; computed: boolean; value: Pattern }[]; rest?: Pattern }
  | { type: "default"; target: Pattern; value: Node }
  | { type: "target"; node: Node };

export type FnNode = {
  type: "fn";
  params: Pattern[];
  rest?: Pattern;
  /** An expression body (arrow) or a list of statements. */
  body: Node | Stmt[];
  exprBody: boolean;
  arrow: boolean;
  name?: string;
};

export type Node =
  | { type: "lit"; value: unknown }
  | { type: "template"; quasis: string[]; exprs: Node[] }
  | { type: "regex"; pattern: string; flags: string }
  | { type: "id"; name: string }
  | { type: "array"; elements: Node[] }
  | { type: "object"; props: ObjectProp[] }
  | FnNode
  | { type: "member"; object: Node; key: Node; label: string; optional: boolean }
  | { type: "call"; callee: Node; args: Node[]; optional: boolean }
  | { type: "new"; callee: Node; args: Node[] }
  | { type: "chain"; expr: Node }
  | { type: "spread"; arg: Node }
  | { type: "unary"; op: string; arg: Node }
  | { type: "update"; op: "++" | "--"; prefix: boolean; target: Node }
  | { type: "binary"; op: string; left: Node; right: Node }
  | { type: "logical"; op: "&&" | "||" | "??"; left: Node; right: Node }
  | { type: "assign"; op: string; target: Pattern; value: Node }
  | { type: "cond"; test: Node; yes: Node; no: Node }
  | { type: "seq"; items: Node[] }
  | { type: "fromAI"; key: string; defaultValue?: unknown };

export type ObjectProp =
  | { kind: "init"; key: Node; computed: boolean; value: Node }
  | { kind: "spread"; arg: Node };

export type Stmt =
  | { type: "expr"; expr: Node }
  | { type: "var"; kind: "let" | "const" | "var"; decls: { target: Pattern; init?: Node }[] }
  | { type: "fn"; name: string; fn: FnNode }
  | { type: "return"; arg?: Node }
  | { type: "if"; test: Node; yes: Stmt; no?: Stmt }
  | { type: "block"; body: Stmt[] }
  | { type: "for"; init?: Stmt; test?: Node; update?: Node; body: Stmt }
  | {
      type: "forof" | "forin";
      kind: "let" | "const" | "var" | null;
      target: Pattern;
      right: Node;
      body: Stmt;
    }
  | { type: "while"; test: Node; body: Stmt }
  | { type: "dowhile"; test: Node; body: Stmt }
  | { type: "break"; label?: string }
  | { type: "continue"; label?: string }
  | { type: "switch"; disc: Node; cases: { test?: Node; body: Stmt[] }[] }
  | { type: "labeled"; label: string; body: Stmt }
  | { type: "throw"; arg: Node }
  | { type: "try"; block: Stmt[]; param?: Pattern; handler?: Stmt[]; finalizer?: Stmt[] }
  | { type: "empty" };

const BINARY_PRECEDENCE: Record<string, number> = {
  "??": 1,
  "||": 2,
  "&&": 3,
  "|": 4,
  "^": 5,
  "&": 6,
  "==": 7,
  "!=": 7,
  "===": 7,
  "!==": 7,
  "<": 8,
  "<=": 8,
  ">": 8,
  ">=": 8,
  in: 8,
  instanceof: 8,
  "<<": 9,
  ">>": 9,
  ">>>": 9,
  "+": 10,
  "-": 10,
  "*": 11,
  "/": 11,
  "%": 11,
  "**": 12,
};

const ASSIGN_OPS = new Set([
  "=",
  "+=",
  "-=",
  "*=",
  "/=",
  "%=",
  "**=",
  "<<=",
  ">>=",
  ">>>=",
  "&=",
  "|=",
  "^=",
  "&&=",
  "||=",
  "??=",
]);

const LITERALS: Record<string, unknown> = {
  true: true,
  false: false,
  null: null,
  undefined: undefined,
};

const RESERVED = new Set([
  "var",
  "let",
  "const",
  "function",
  "return",
  "if",
  "else",
  "for",
  "while",
  "do",
  "break",
  "continue",
  "try",
  "catch",
  "finally",
  "throw",
  "new",
  "typeof",
  "void",
  "delete",
  "in",
  "instanceof",
  "true",
  "false",
  "null",
  "class",
  "switch",
  "case",
  "default",
  "this",
  "import",
  "export",
  "await",
  "yield",
  "with",
]);

const MAX_DEPTH = 150;

class Parser {
  private pos = 0;
  private depth = 0;
  /** True while the start of a `for (` is read, where `in` is not an operator. */
  private noIn = false;
  private readonly tokens: Token[];
  constructor(source: string, depth: number) {
    this.tokens = tokenize(source);
    this.depth = depth;
  }

  private peek(offset = 0): Token {
    return (this.tokens[this.pos + offset] ?? this.tokens[this.tokens.length - 1]) as Token;
  }

  private isOp(value: string, offset = 0) {
    const token = this.peek(offset);
    return token.kind === "op" && token.value === value;
  }

  private isWord(value: string, offset = 0) {
    const token = this.peek(offset);
    return token.kind === "id" && token.value === value;
  }

  private eatOp(value: string): boolean {
    if (!this.isOp(value)) return false;
    this.pos++;
    return true;
  }

  private expectOp(value: string) {
    if (!this.isOp(value)) throw new ExpressionError(`Expected "${value}"`);
    this.pos++;
  }

  private enter() {
    if (++this.depth > MAX_DEPTH) throw new ExpressionError("The expression is nested too deep");
  }

  private leave() {
    this.depth--;
  }

  parseExpressionOnly(): Node {
    const node = this.expression();
    this.eatOp(";");
    if (this.peek().kind !== "end") throw new ExpressionError("Unexpected token after expression");
    return node;
  }

  // ---- expressions

  private expression(): Node {
    const first = this.assign();
    if (!this.isOp(",")) return first;
    const items = [first];
    while (this.eatOp(",")) items.push(this.assign());
    return { type: "seq", items };
  }

  private assign(): Node {
    this.enter();
    try {
      if (this.isArrowAhead()) return this.arrow();
      const left = this.ternary();
      const token = this.peek();
      if (token.kind === "op" && ASSIGN_OPS.has(token.value)) {
        this.pos++;
        const target = this.toPattern(left, token.value !== "=");
        const value = this.assign();
        return { type: "assign", op: token.value, target, value };
      }
      return left;
    } finally {
      this.leave();
    }
  }

  private ternary(): Node {
    const test = this.binary(1);
    if (!this.isOp("?")) return test;
    this.pos++;
    const yes = this.assign();
    this.expectOp(":");
    const no = this.assign();
    return { type: "cond", test, yes, no };
  }

  private binary(minPrecedence: number): Node {
    let left = this.unary();
    for (;;) {
      const token = this.peek();
      let op: string | undefined;
      if (token.kind === "op") op = token.value;
      else if (
        token.kind === "id" &&
        ((token.value === "in" && !this.noIn) || token.value === "instanceof")
      ) {
        op = token.value;
      }
      if (op === undefined) break;
      const precedence = BINARY_PRECEDENCE[op];
      if (precedence === undefined || precedence < minPrecedence) break;
      if (op === "**" && left.type === "unary") {
        throw new ExpressionError("Put brackets around a unary operator before **");
      }
      this.pos++;
      // "**" is right to left.
      const right = this.binary(op === "**" ? precedence : precedence + 1);
      if (op === "??" || op === "||" || op === "&&") {
        // As in JavaScript, "??" does not mix with "||" or "&&" without brackets.
        const mixes = (node: Node) =>
          node.type === "logical" && (op === "??" ? node.op !== "??" : node.op === "??");
        if (mixes(left) || mixes(right)) {
          throw new ExpressionError('Put brackets around "??" when you mix it with "||" or "&&"');
        }
      }
      left =
        op === "&&" || op === "||" || op === "??"
          ? { type: "logical", op, left, right }
          : { type: "binary", op, left, right };
    }
    return left;
  }

  private unary(): Node {
    const token = this.peek();
    if (token.kind === "op" && ["!", "-", "+", "~"].includes(token.value)) {
      this.pos++;
      this.enter();
      try {
        return { type: "unary", op: token.value, arg: this.unary() };
      } finally {
        this.leave();
      }
    }
    if (token.kind === "op" && (token.value === "++" || token.value === "--")) {
      this.pos++;
      return { type: "update", op: token.value, prefix: true, target: this.unary() };
    }
    if (token.kind === "id" && ["typeof", "void", "delete"].includes(token.value)) {
      this.pos++;
      this.enter();
      try {
        return { type: "unary", op: token.value, arg: this.unary() };
      } finally {
        this.leave();
      }
    }
    const node = this.postfix();
    const next = this.peek();
    if (next.kind === "op" && (next.value === "++" || next.value === "--") && !next.nl) {
      this.pos++;
      return { type: "update", op: next.value, prefix: false, target: node };
    }
    return node;
  }

  private args(): Node[] {
    const out: Node[] = [];
    while (!this.isOp(")")) {
      if (this.eatOp("...")) out.push({ type: "spread", arg: this.assign() });
      else out.push(this.assign());
      if (!this.eatOp(",")) break;
    }
    this.expectOp(")");
    return out;
  }

  private postfix(): Node {
    let node: Node;
    if (this.isWord("new")) {
      this.pos++;
      let callee = this.primary();
      while (this.isOp(".") || this.isOp("[")) {
        if (this.eatOp(".")) callee = this.dotMember(callee, false);
        else {
          this.pos++;
          const key = this.expression();
          this.expectOp("]");
          callee = this.computedMember(callee, key, false);
        }
      }
      const args = this.eatOp("(") ? this.args() : [];
      node = { type: "new", callee, args };
    } else {
      node = this.primary();
    }
    let optional = false;
    for (;;) {
      if (this.isOp("?.")) {
        this.pos++;
        optional = true;
        if (this.eatOp("("))
          node = { type: "call", callee: node, args: this.args(), optional: true };
        else if (this.eatOp("[")) {
          const key = this.expression();
          this.expectOp("]");
          node = this.computedMember(node, key, true);
        } else node = this.dotMember(node, true);
      } else if (this.isOp(".")) {
        this.pos++;
        node = this.dotMember(node, false);
      } else if (this.isOp("[")) {
        this.pos++;
        const key = this.expression();
        this.expectOp("]");
        node = this.computedMember(node, key, false);
      } else if (this.isOp("(")) {
        this.pos++;
        node = { type: "call", callee: node, args: this.args(), optional: false };
      } else if (this.peek().kind === "template") {
        throw new ExpressionError("Tagged templates are not allowed");
      } else break;
    }
    return optional ? { type: "chain", expr: node } : node;
  }

  private dotMember(object: Node, optional: boolean): Node {
    const token = this.peek();
    if (token.kind !== "id") throw new ExpressionError('Expected a name after "."');
    this.pos++;
    return {
      type: "member",
      object,
      key: { type: "lit", value: token.value },
      label: token.value,
      optional,
    };
  }

  private computedMember(object: Node, key: Node, optional: boolean): Node {
    return {
      type: "member",
      object,
      key,
      label: key.type === "lit" ? String(key.value) : "[…]",
      optional,
    };
  }

  private subExpression(source: string): Node {
    const parser = new Parser(source, this.depth);
    return parser.parseExpressionOnly();
  }

  private primary(): Node {
    const token = this.peek();
    this.pos++;
    switch (token.kind) {
      case "num":
      case "str":
        return { type: "lit", value: token.value };
      case "template":
        return {
          type: "template",
          quasis: token.quasis,
          exprs: token.sources.map((s) => this.subExpression(s)),
        };
      case "regex":
        return { type: "regex", pattern: token.pattern, flags: token.flags };
      case "fromAI": {
        const { key, defaultValue } = token.call;
        return { type: "fromAI", key, ...(defaultValue === undefined ? {} : { defaultValue }) };
      }
      case "id":
        return this.identifier(token.value);
      case "op":
        break;
      default:
        throw new ExpressionError("Unexpected end or token in expression");
    }
    if (token.value === "(") {
      const inner = this.expression();
      this.expectOp(")");
      // A group ends an optional chain: `(a?.b).c` fails when `a` is null.
      return inner.type === "chain" || inner.type === "logical" || inner.type === "unary"
        ? { type: "seq", items: [inner] }
        : inner;
    }
    if (token.value === "[") return this.arrayLiteral();
    if (token.value === "{") return this.objectLiteral();
    throw new ExpressionError(
      token.value === "}" || token.value === ")" || token.value === "]"
        ? `Unexpected "${token.value}"`
        : "Unexpected end or token in expression",
    );
  }

  private identifier(name: string): Node {
    if (Object.hasOwn(LITERALS, name)) return { type: "lit", value: LITERALS[name] };
    if (name === "function") return this.functionExpression();
    if (name === "this") return { type: "lit", value: undefined };
    if (RESERVED.has(name) && !["of"].includes(name)) {
      throw new ExpressionError(`"${name}" is not allowed here`);
    }
    return { type: "id", name };
  }

  private arrayLiteral(): Node {
    const elements: Node[] = [];
    while (!this.isOp("]")) {
      if (this.isOp(",")) {
        this.pos++;
        elements.push({ type: "lit", value: undefined });
        continue;
      }
      if (this.eatOp("...")) elements.push({ type: "spread", arg: this.assign() });
      else elements.push(this.assign());
      if (!this.eatOp(",")) break;
    }
    this.expectOp("]");
    return { type: "array", elements };
  }

  private propertyKey(): { key: Node; computed: boolean; shorthandName?: string } {
    const token = this.peek();
    this.pos++;
    if (token.kind === "id") {
      return {
        key: { type: "lit", value: token.value },
        computed: false,
        shorthandName: token.value,
      };
    }
    if (token.kind === "str" || token.kind === "num") {
      return { key: { type: "lit", value: String(token.value) }, computed: false };
    }
    if (token.kind === "op" && token.value === "[") {
      const key = this.assign();
      this.expectOp("]");
      return { key, computed: true };
    }
    throw new ExpressionError("Expected a property name");
  }

  private objectLiteral(): Node {
    const props: ObjectProp[] = [];
    while (!this.isOp("}")) {
      if (this.eatOp("...")) {
        props.push({ kind: "spread", arg: this.assign() });
      } else {
        const { key, computed, shorthandName } = this.propertyKey();
        if (this.eatOp(":")) {
          props.push({ kind: "init", key, computed, value: this.assign() });
        } else if (this.isOp("(")) {
          // A method: `{ f(a) { return a; } }`.
          const fn = this.functionRest(false, key.type === "lit" ? String(key.value) : undefined);
          props.push({ kind: "init", key, computed, value: fn });
        } else if (shorthandName !== undefined && !computed) {
          if (this.isOp("=")) throw new ExpressionError("Unexpected default value in an object");
          props.push({
            kind: "init",
            key,
            computed: false,
            value: { type: "id", name: shorthandName },
          });
        } else {
          throw new ExpressionError('Expected ":" in an object');
        }
      }
      if (!this.eatOp(",")) break;
    }
    this.expectOp("}");
    return { type: "object", props };
  }

  // ---- functions

  /** True at `x =>` or at the "(" of `(a, b) =>`. */
  private isArrowAhead(): boolean {
    const token = this.peek();
    if (token.kind === "id" && this.isOp("=>", 1) && !RESERVED.has(token.value)) return true;
    if (!(token.kind === "op" && token.value === "(")) return false;
    let depth = 0;
    for (let i = this.pos; i < this.tokens.length; i++) {
      const t = this.tokens[i] as Token;
      if (t.kind === "op") {
        if (t.value === "(" || t.value === "[" || t.value === "{") depth++;
        else if (t.value === ")" || t.value === "]" || t.value === "}") {
          depth--;
          if (depth === 0) {
            const next = this.tokens[i + 1];
            return next?.kind === "op" && next.value === "=>";
          }
        }
      } else if (t.kind === "end") return false;
    }
    return false;
  }

  private arrow(): Node {
    const params: Pattern[] = [];
    let rest: Pattern | undefined;
    const token = this.peek();
    if (token.kind === "id") {
      this.pos++;
      params.push({ type: "id", name: token.value });
    } else {
      this.expectOp("(");
      while (!this.isOp(")")) {
        if (this.eatOp("...")) {
          rest = this.bindingTarget();
          break;
        }
        params.push(this.bindingWithDefault());
        if (!this.eatOp(",")) break;
      }
      this.expectOp(")");
    }
    this.expectOp("=>");
    if (this.isOp("{")) {
      this.pos++;
      const body = this.statementsUntilBrace();
      return { type: "fn", params, ...(rest ? { rest } : {}), body, exprBody: false, arrow: true };
    }
    const body = this.assign();
    return { type: "fn", params, ...(rest ? { rest } : {}), body, exprBody: true, arrow: true };
  }

  private functionExpression(): Node {
    let name: string | undefined;
    const token = this.peek();
    if (token.kind === "id") {
      name = token.value;
      this.pos++;
    }
    return this.functionRest(true, name);
  }

  /** The parameters and the body of a `function`, after its name. */
  private functionRest(_named: boolean, name?: string): FnNode {
    this.expectOp("(");
    const params: Pattern[] = [];
    let rest: Pattern | undefined;
    while (!this.isOp(")")) {
      if (this.eatOp("...")) {
        rest = this.bindingTarget();
        break;
      }
      params.push(this.bindingWithDefault());
      if (!this.eatOp(",")) break;
    }
    this.expectOp(")");
    this.expectOp("{");
    const body = this.statementsUntilBrace();
    return {
      type: "fn",
      params,
      ...(rest ? { rest } : {}),
      body,
      exprBody: false,
      arrow: false,
      ...(name ? { name } : {}),
    };
  }

  // ---- patterns

  private bindingWithDefault(): Pattern {
    const target = this.bindingTarget();
    if (this.eatOp("=")) return { type: "default", target, value: this.assign() };
    return target;
  }

  private bindingTarget(): Pattern {
    const token = this.peek();
    if (token.kind === "id") {
      if (RESERVED.has(token.value)) throw new ExpressionError(`"${token.value}" is not a name`);
      this.pos++;
      return { type: "id", name: token.value };
    }
    if (this.eatOp("[")) {
      const elements: (Pattern | null)[] = [];
      let rest: Pattern | undefined;
      while (!this.isOp("]")) {
        if (this.isOp(",")) {
          this.pos++;
          elements.push(null);
          continue;
        }
        if (this.eatOp("...")) {
          rest = this.bindingTarget();
          break;
        }
        elements.push(this.bindingWithDefault());
        if (!this.eatOp(",")) break;
      }
      this.expectOp("]");
      return { type: "array", elements, ...(rest ? { rest } : {}) };
    }
    if (this.eatOp("{")) {
      const props: { key: Node; computed: boolean; value: Pattern }[] = [];
      let rest: Pattern | undefined;
      while (!this.isOp("}")) {
        if (this.eatOp("...")) {
          rest = this.bindingTarget();
          break;
        }
        const { key, computed, shorthandName } = this.propertyKey();
        let value: Pattern;
        if (this.eatOp(":")) value = this.bindingWithDefault();
        else if (shorthandName !== undefined) {
          value = { type: "id", name: shorthandName };
          if (this.eatOp("=")) value = { type: "default", target: value, value: this.assign() };
        } else throw new ExpressionError('Expected ":" in a pattern');
        props.push({ key, computed, value });
        if (!this.eatOp(",")) break;
      }
      this.expectOp("}");
      return { type: "object", props, ...(rest ? { rest } : {}) };
    }
    throw new ExpressionError("Expected a name");
  }

  /** Turns an expression that was read before "=" into a target. */
  private toPattern(node: Node, simple: boolean): Pattern {
    switch (node.type) {
      case "id":
        return { type: "id", name: node.name };
      case "member":
        return { type: "target", node };
      case "array": {
        if (simple) break;
        const elements: (Pattern | null)[] = [];
        let rest: Pattern | undefined;
        for (const element of node.elements) {
          if (element.type === "spread") rest = this.toPattern(element.arg, false);
          else elements.push(this.toPattern(element, false));
        }
        return { type: "array", elements, ...(rest ? { rest } : {}) };
      }
      case "object": {
        if (simple) break;
        const props: { key: Node; computed: boolean; value: Pattern }[] = [];
        let rest: Pattern | undefined;
        for (const prop of node.props) {
          if (prop.kind === "spread") rest = this.toPattern(prop.arg, false);
          else
            props.push({
              key: prop.key,
              computed: prop.computed,
              value: this.toPattern(prop.value, false),
            });
        }
        return { type: "object", props, ...(rest ? { rest } : {}) };
      }
      case "assign":
        if (node.op === "=" && !simple)
          return { type: "default", target: node.target, value: node.value };
        break;
      default:
        break;
    }
    throw new ExpressionError("Cannot assign to this");
  }

  // ---- statements

  private statementsUntilBrace(): Stmt[] {
    const body: Stmt[] = [];
    while (!this.isOp("}")) {
      if (this.peek().kind === "end") throw new ExpressionError('Expected "}"');
      body.push(this.statement());
    }
    this.pos++;
    return body;
  }

  private endStatement() {
    if (this.eatOp(";")) return;
    const token = this.peek();
    if (token.kind === "end" || token.nl || (token.kind === "op" && token.value === "}")) return;
    throw new ExpressionError('Expected ";"');
  }

  private declaration(kind: "let" | "const" | "var", inFor: boolean): Stmt {
    const decls: { target: Pattern; init?: Node }[] = [];
    do {
      const target = this.bindingTarget();
      if (this.eatOp("=")) decls.push({ target, init: this.assign() });
      else {
        if (kind === "const" && !inFor) throw new ExpressionError("A const needs a value");
        decls.push({ target });
      }
    } while (this.eatOp(","));
    return { type: "var", kind, decls };
  }

  private statement(): Stmt {
    this.enter();
    try {
      return this.statementInner();
    } finally {
      this.leave();
    }
  }

  private statementInner(): Stmt {
    const token = this.peek();
    if (token.kind === "op") {
      if (token.value === "{") {
        this.pos++;
        return { type: "block", body: this.statementsUntilBrace() };
      }
      if (token.value === ";") {
        this.pos++;
        return { type: "empty" };
      }
    }
    if (token.kind === "id") {
      switch (token.value) {
        case "let":
        case "const":
        case "var": {
          this.pos++;
          const stmt = this.declaration(token.value, false);
          this.endStatement();
          return stmt;
        }
        case "function": {
          if (this.peek(1).kind === "id") {
            this.pos++;
            const nameToken = this.peek();
            const name = nameToken.kind === "id" ? nameToken.value : "";
            this.pos++;
            return { type: "fn", name, fn: this.functionRest(true, name) };
          }
          break;
        }
        case "return": {
          this.pos++;
          const next = this.peek();
          let arg: Node | undefined;
          if (
            !(
              next.kind === "end" ||
              next.nl ||
              (next.kind === "op" && (next.value === ";" || next.value === "}"))
            )
          ) {
            arg = this.expression();
          }
          this.endStatement();
          return { type: "return", ...(arg ? { arg } : {}) };
        }
        case "if": {
          this.pos++;
          this.expectOp("(");
          const test = this.expression();
          this.expectOp(")");
          const yes = this.statement();
          let no: Stmt | undefined;
          if (this.isWord("else")) {
            this.pos++;
            no = this.statement();
          }
          return { type: "if", test, yes, ...(no ? { no } : {}) };
        }
        case "for":
          return this.forStatement();
        case "while": {
          this.pos++;
          this.expectOp("(");
          const test = this.expression();
          this.expectOp(")");
          return { type: "while", test, body: this.statement() };
        }
        case "do": {
          this.pos++;
          const body = this.statement();
          if (!this.isWord("while")) throw new ExpressionError('Expected "while"');
          this.pos++;
          this.expectOp("(");
          const test = this.expression();
          this.expectOp(")");
          this.eatOp(";");
          return { type: "dowhile", test, body };
        }
        case "break":
        case "continue": {
          this.pos++;
          const next = this.peek();
          let label: string | undefined;
          if (next.kind === "id" && !next.nl && !RESERVED.has(next.value)) {
            label = next.value;
            this.pos++;
          }
          this.endStatement();
          return { type: token.value, ...(label ? { label } : {}) };
        }
        case "switch":
          return this.switchStatement();
        case "throw": {
          this.pos++;
          const arg = this.expression();
          this.endStatement();
          return { type: "throw", arg };
        }
        case "try":
          return this.tryStatement();
        case "class":
        case "import":
        case "export":
        case "with":
          throw new ExpressionError(`"${token.value}" is not allowed`);
        default:
          break;
      }
    }
    if (token.kind === "id" && this.isOp(":", 1) && !RESERVED.has(token.value)) {
      this.pos += 2;
      return { type: "labeled", label: token.value, body: this.statement() };
    }
    const expr = this.expression();
    this.endStatement();
    return { type: "expr", expr };
  }

  private switchStatement(): Stmt {
    this.pos++;
    this.expectOp("(");
    const disc = this.expression();
    this.expectOp(")");
    this.expectOp("{");
    const cases: { test?: Node; body: Stmt[] }[] = [];
    while (!this.isOp("}")) {
      let test: Node | undefined;
      if (this.isWord("case")) {
        this.pos++;
        test = this.expression();
      } else if (this.isWord("default")) {
        this.pos++;
      } else throw new ExpressionError('Expected "case" or "default"');
      this.expectOp(":");
      const body: Stmt[] = [];
      while (!this.isOp("}") && !this.isWord("case") && !this.isWord("default")) {
        if (this.peek().kind === "end") throw new ExpressionError('Expected "}"');
        body.push(this.statement());
      }
      cases.push({ ...(test ? { test } : {}), body });
    }
    this.pos++;
    return { type: "switch", disc, cases };
  }

  private tryStatement(): Stmt {
    this.pos++;
    this.expectOp("{");
    const block = this.statementsUntilBrace();
    let param: Pattern | undefined;
    let handler: Stmt[] | undefined;
    let finalizer: Stmt[] | undefined;
    if (this.isWord("catch")) {
      this.pos++;
      if (this.eatOp("(")) {
        param = this.bindingTarget();
        this.expectOp(")");
      }
      this.expectOp("{");
      handler = this.statementsUntilBrace();
    }
    if (this.isWord("finally")) {
      this.pos++;
      this.expectOp("{");
      finalizer = this.statementsUntilBrace();
    }
    if (!handler && !finalizer) throw new ExpressionError('A "try" needs "catch" or "finally"');
    return {
      type: "try",
      block,
      ...(param ? { param } : {}),
      ...(handler ? { handler } : {}),
      ...(finalizer ? { finalizer } : {}),
    };
  }

  private forStatement(): Stmt {
    this.pos++;
    this.expectOp("(");
    const token = this.peek();
    let init: Stmt | undefined;
    if (
      token.kind === "id" &&
      (token.value === "let" || token.value === "const" || token.value === "var")
    ) {
      const kind = token.value;
      this.pos++;
      const target = this.bindingTarget();
      if (this.isWord("of") || this.isWord("in")) {
        const type = this.isWord("of") ? "forof" : "forin";
        this.pos++;
        const right = type === "forof" ? this.assign() : this.expression();
        this.expectOp(")");
        return { type, kind, target, right, body: this.statement() };
      }
      // A normal `for`: read the rest of the declaration.
      const decls: { target: Pattern; init?: Node }[] = [];
      let first = true;
      do {
        const pattern = first ? target : this.bindingTarget();
        first = false;
        if (this.eatOp("=")) decls.push({ target: pattern, init: this.assign() });
        else decls.push({ target: pattern });
      } while (this.eatOp(","));
      init = { type: "var", kind, decls };
    } else if (!this.isOp(";")) {
      this.noIn = true;
      const left = this.expression();
      this.noIn = false;
      if (this.isWord("of") || this.isWord("in")) {
        const type = this.isWord("of") ? "forof" : "forin";
        this.pos++;
        const right = this.expression();
        this.expectOp(")");
        return {
          type,
          kind: null,
          target: this.toPattern(left, false),
          right,
          body: this.statement(),
        };
      }
      init = { type: "expr", expr: left };
    }
    this.expectOp(";");
    const test = this.isOp(";") ? undefined : this.expression();
    this.expectOp(";");
    const update = this.isOp(")") ? undefined : this.expression();
    this.expectOp(")");
    return {
      type: "for",
      ...(init ? { init } : {}),
      ...(test ? { test } : {}),
      ...(update ? { update } : {}),
      body: this.statement(),
    };
  }
}

export function parseSource(source: string): Node {
  return new Parser(source, 0).parseExpressionOnly();
}
