// SPDX-License-Identifier: AGPL-3.0-only
import { RE2JS } from "re2js";
import { ExpressionError } from "./errors";
import { type Ctx, MAX_SIZE } from "./host";

/**
 * A regular expression of an expression. It runs on a linear-time engine, so a bad pattern cannot
 * freeze the process. Backreferences and lookahead do not work there.
 */
export class SafeRegExp {
  lastIndex = 0;
  private readonly program: RE2JS;
  private readonly groupNames: string[];

  constructor(
    readonly source: string,
    readonly flags: string,
  ) {
    if (source.length > 10_000) throw new ExpressionError("The pattern is too long");
    let bits = 0;
    for (const flag of new Set(flags)) {
      if (!"gimsuy".includes(flag)) {
        throw new ExpressionError(`The regular expression flag "${flag}" is not supported`);
      }
      if (flag === "i") bits |= RE2JS.CASE_INSENSITIVE;
      else if (flag === "m") bits |= RE2JS.MULTILINE;
      else if (flag === "s") bits |= RE2JS.DOTALL;
    }
    if (new Set(flags).size !== flags.length) throw new ExpressionError("Repeated regex flag");
    this.program = compile(source, bits);
    const names = this.program.namedGroups();
    this.groupNames = [];
    for (const [name, index] of Object.entries(names)) this.groupNames[index] = name;
    Object.freeze(this.groupNames);
  }

  get global(): boolean {
    return this.flags.includes("g");
  }

  get sticky(): boolean {
    return this.flags.includes("y");
  }

  /** The first match at or after `from`. The result is like the one of `RegExp.exec`. */
  find(input: string, from: number): Match | null {
    if (from > input.length) return null;
    const matcher = this.program.matcher(input);
    if (!matcher.find(from)) return null;
    if (this.sticky && matcher.start() !== from) return null;
    const groups: (string | undefined)[] = [];
    for (let i = 0; i <= matcher.groupCount(); i++) groups.push(matcher.group(i) ?? undefined);
    const named: Record<string, string | undefined> = {};
    this.groupNames.forEach((name, index) => {
      if (name) named[name] = groups[index];
    });
    return {
      index: matcher.start(),
      end: matcher.end(),
      groups,
      named: this.groupNames.length > 0 ? named : undefined,
    };
  }

  /** `exec` with the `lastIndex` rules of a regex with the `g` or `y` flag. */
  exec(input: string): Match | null {
    const useIndex = this.global || this.sticky;
    const found = this.find(input, useIndex ? this.lastIndex : 0);
    if (useIndex) this.lastIndex = found ? found.end : 0;
    return found;
  }

  /** All matches, from the start. */
  all(input: string): Match[] {
    const out: Match[] = [];
    let at = 0;
    while (at <= input.length) {
      const found = this.find(input, at);
      if (!found) break;
      out.push(found);
      if (out.length > MAX_SIZE) throw new ExpressionError("Too many matches");
      at = found.end === found.index ? found.end + 1 : found.end;
    }
    return out;
  }

  toString(): string {
    return `/${this.source}/${this.flags}`;
  }
}

export type Match = {
  index: number;
  end: number;
  groups: (string | undefined)[];
  named: Record<string, string | undefined> | undefined;
};

const programs = new Map<string, RE2JS>();

function compile(source: string, bits: number): RE2JS {
  const key = `${bits}/${source}`;
  const cached = programs.get(key);
  if (cached) return cached;
  let program: RE2JS;
  try {
    program = RE2JS.compile(RE2JS.translateRegExp(source), bits);
  } catch (error) {
    const detail = error instanceof Error ? error.message : "bad pattern";
    throw new ExpressionError(
      `This regular expression is not supported: ${detail}. Backreferences and lookaround do not work`,
    );
  }
  programs.set(key, program);
  if (programs.size > 200) {
    const oldest = programs.keys().next();
    if (!oldest.done) programs.delete(oldest.value);
  }
  return program;
}

/** The array that `RegExp.exec` and `String.match` give. */
export function matchArray(found: Match, input: string, ctx: Ctx): unknown[] {
  const list: unknown[] = [...found.groups];
  Object.defineProperty(list, "index", { value: found.index, enumerable: true });
  Object.defineProperty(list, "input", { value: input, enumerable: true });
  Object.defineProperty(list, "groups", {
    value: found.named ? ctx.own({ ...found.named }) : undefined,
    enumerable: true,
  });
  return ctx.own(list);
}

/** `$1`, `$&`, `$<name>` and the like in the text of a replacement. */
function expand(template: string, found: Match, input: string): string {
  let out = "";
  for (let i = 0; i < template.length; i++) {
    const ch = template[i] as string;
    if (ch !== "$" || i === template.length - 1) {
      out += ch;
      continue;
    }
    const next = template[i + 1] as string;
    if (next === "$") {
      out += "$";
      i++;
    } else if (next === "&") {
      out += found.groups[0] ?? "";
      i++;
    } else if (next === "`") {
      out += input.slice(0, found.index);
      i++;
    } else if (next === "'") {
      out += input.slice(found.end);
      i++;
    } else if (/[0-9]/.test(next)) {
      const two = template.slice(i + 1, i + 3);
      const index =
        /^[0-9]{2}$/.test(two) && Number(two) < found.groups.length ? Number(two) : Number(next);
      if (index >= 1 && index < found.groups.length) {
        out += found.groups[index] ?? "";
        i += String(index).length === 2 && Number(two) === index ? 2 : 1;
      } else out += "$";
    } else if (next === "<" && found.named) {
      const close = template.indexOf(">", i);
      if (close === -1) out += "$";
      else {
        out += found.named[template.slice(i + 2, close)] ?? "";
        i = close;
      }
    } else out += "$";
  }
  return out;
}

/** `String.prototype.replace` and `replaceAll` with a regex. */
export function regexReplace(
  re: SafeRegExp,
  input: string,
  replacement: unknown,
  ctx: Ctx,
  all: boolean,
): string {
  if (all && !re.global) throw new ExpressionError("replaceAll needs a regex with the g flag");
  const matches = re.global
    ? re.all(input)
    : [re.find(input, 0)].filter((m): m is Match => m !== null);
  let out = "";
  let last = 0;
  let charged = 0;
  for (const found of matches) {
    out += input.slice(last, found.index);
    if (typeof replacement === "function" || typeof replacement === "object") {
      const callback = ctx.callable(replacement) as (...a: unknown[]) => unknown;
      const args: unknown[] = [...found.groups, found.index, input];
      if (found.named) args.push(ctx.own({ ...found.named }));
      out += String(callback(...args));
    } else out += expand(String(replacement), found, input);
    last = found.end;
    // Only the new part is charged, so the cost does not grow with the square of the matches.
    ctx.charge((out.length - charged) >> 6);
    charged = out.length - ((out.length - charged) & 63);
    if (out.length > MAX_SIZE * 10) throw new ExpressionError("The text is too long");
  }
  return out + input.slice(last);
}

/** `String.prototype.split` with a regex. */
export function regexSplit(re: SafeRegExp, input: string, limit: number | undefined): string[] {
  const out: string[] = [];
  const max = limit === undefined ? MAX_SIZE : limit;
  if (input === "") return re.find(input, 0) ? [] : [""];
  let last = 0;
  let at = 0;
  while (at < input.length && out.length < max) {
    const found = re.find(input, at);
    if (!found || found.index >= input.length) break;
    if (found.end === found.index && found.index === last) {
      at = found.index + 1;
      if (found.index === 0 || found.index >= input.length) continue;
    }
    if (found.end === found.index && found.index === 0) {
      at = 1;
      continue;
    }
    out.push(input.slice(last, found.index));
    for (const group of found.groups.slice(1)) out.push(group as string);
    last = found.end;
    at = found.end === found.index ? found.end + 1 : found.end;
  }
  out.push(input.slice(last));
  return out.slice(0, max);
}
