// SPDX-License-Identifier: AGPL-3.0-only
import { ExpressionError } from "./errors";
import { FROM_AI_HEAD, type FromAICall, readFromAI } from "./from-ai";

type TokenBody =
  | { kind: "fromAI"; call: FromAICall }
  | { kind: "num"; value: number }
  | { kind: "str"; value: string }
  | { kind: "template"; quasis: string[]; sources: string[] }
  | { kind: "regex"; pattern: string; flags: string }
  | { kind: "id"; value: string }
  | { kind: "op"; value: string }
  | { kind: "end" };

export type Token = TokenBody & {
  /** A line break comes before this token. */
  nl: boolean;
};

const OPERATORS = [
  ">>>=",
  "...",
  "**=",
  "<<=",
  ">>=",
  ">>>",
  "===",
  "!==",
  "&&=",
  "||=",
  "??=",
  "=>",
  "==",
  "!=",
  "<=",
  ">=",
  "&&",
  "||",
  "??",
  "?.",
  "**",
  "++",
  "--",
  "+=",
  "-=",
  "*=",
  "/=",
  "%=",
  "&=",
  "|=",
  "^=",
  "<<",
  ">>",
  "+",
  "-",
  "*",
  "/",
  "%",
  "<",
  ">",
  "!",
  "?",
  ":",
  ".",
  "[",
  "]",
  "(",
  ")",
  "{",
  "}",
  ",",
  "=",
  "&",
  "|",
  "^",
  "~",
  ";",
];

/** After these words a "/" starts a regex, not a division. */
const REGEX_AFTER_WORD = new Set([
  "return",
  "typeof",
  "instanceof",
  "in",
  "of",
  "new",
  "delete",
  "void",
  "throw",
  "case",
  "do",
  "else",
]);

const ID_START = /[\p{L}_$]/u;
const ID_PART = /[\p{L}\p{N}_$‌‍]/u;

function readEscape(source: string, i: number): { text: string; next: number } {
  const ch = source[i] as string;
  switch (ch) {
    case "n":
      return { text: "\n", next: i + 1 };
    case "t":
      return { text: "\t", next: i + 1 };
    case "r":
      return { text: "\r", next: i + 1 };
    case "b":
      return { text: "\b", next: i + 1 };
    case "f":
      return { text: "\f", next: i + 1 };
    case "v":
      return { text: "\v", next: i + 1 };
    case "0":
      if (!/[0-9]/.test(source[i + 1] ?? "")) return { text: "\0", next: i + 1 };
      return { text: "0", next: i + 1 };
    case "x": {
      const hex = source.slice(i + 1, i + 3);
      if (/^[0-9a-fA-F]{2}$/.test(hex)) {
        return { text: String.fromCharCode(Number.parseInt(hex, 16)), next: i + 3 };
      }
      throw new ExpressionError("Bad escape in text");
    }
    case "u": {
      if (source[i + 1] === "{") {
        const end = source.indexOf("}", i);
        const hex = source.slice(i + 2, end);
        const code = Number.parseInt(hex, 16);
        if (end === -1 || !/^[0-9a-fA-F]+$/.test(hex) || code > 0x10ffff) {
          throw new ExpressionError("Bad escape in text");
        }
        return { text: String.fromCodePoint(code), next: end + 1 };
      }
      const hex = source.slice(i + 1, i + 5);
      if (/^[0-9a-fA-F]{4}$/.test(hex)) {
        return { text: String.fromCharCode(Number.parseInt(hex, 16)), next: i + 5 };
      }
      throw new ExpressionError("Bad escape in text");
    }
    case "\r":
      return { text: "", next: source[i + 1] === "\n" ? i + 2 : i + 1 };
    case "\n":
    case " ":
    case " ":
      return { text: "", next: i + 1 };
    default:
      return { text: ch, next: i + 1 };
  }
}

/**
 * Finds the end of a part of source text. `from` is just after an opening "{". Returns the index
 * of the matching "}". Text, template and comment parts are skipped. A "/" that starts a regex is
 * skipped too.
 */
export function findClosingBrace(source: string, from: number): number {
  let depth = 0;
  let last = "{";
  let word = "";
  /** The sign before the current word. */
  let beforeWord = "{";
  let i = from;
  while (i < source.length) {
    const ch = source[i] as string;
    if (ch === '"' || ch === "'") {
      i++;
      while (i < source.length && source[i] !== ch) i += source[i] === "\\" ? 2 : 1;
      i++;
      last = ch;
      word = "";
    } else if (ch === "`") {
      i = skipTemplate(source, i + 1);
      last = ch;
      word = "";
    } else if (ch === "/" && source[i + 1] === "/") {
      while (i < source.length && source[i] !== "\n") i++;
    } else if (ch === "/" && source[i + 1] === "*") {
      const end = source.indexOf("*/", i + 2);
      i = end === -1 ? source.length : end + 2;
    } else if (
      ch === "/" &&
      (/[({[,=:!&|?{};+\-*%<>~^]/.test(last) || (REGEX_AFTER_WORD.has(word) && beforeWord !== "."))
    ) {
      i++;
      let inClass = false;
      while (i < source.length && (inClass || source[i] !== "/")) {
        if (source[i] === "\\") i++;
        else if (source[i] === "[") inClass = true;
        else if (source[i] === "]") inClass = false;
        i++;
      }
      i++;
      last = "/";
      word = "";
    } else {
      if (ch === "{") depth++;
      else if (ch === "}") {
        if (depth === 0) return i;
        depth--;
      }
      if (/\s/.test(ch)) {
        i++;
        continue;
      }
      if (/[\w$]/.test(ch)) {
        if (/[\w$]/.test(last)) word += ch;
        else {
          word = ch;
          beforeWord = last;
        }
        last = ch;
      } else {
        word = "";
        last = ch;
      }
      i++;
    }
  }
  return -1;
}

/** `from` is just after the opening backtick. Returns the index after the closing backtick. */
function skipTemplate(source: string, from: number): number {
  let i = from;
  while (i < source.length && source[i] !== "`") {
    if (source[i] === "\\") i += 2;
    else if (source[i] === "$" && source[i + 1] === "{") {
      const end = findClosingBrace(source, i + 2);
      if (end === -1) return source.length;
      i = end + 1;
    } else i++;
  }
  return i + 1;
}

function readNumber(source: string, i: number): { value: number; end: number } {
  const rest = source.slice(i);
  const prefixed = /^0[xX][0-9a-fA-F_]+|^0[bB][01_]+|^0[oO][0-7_]+/.exec(rest);
  if (prefixed)
    return { value: Number(prefixed[0].replace(/_/g, "")), end: i + prefixed[0].length };
  const match =
    /^(?:[0-9][0-9_]*\.(?=\.)|[0-9][0-9_]*(?:\.[0-9][0-9_]*)?|\.[0-9][0-9_]*)(?:[eE][+-]?[0-9]+)?/.exec(
      rest,
    );
  const text = match?.[0] ?? rest[0] ?? "";
  return { value: Number(text.replace(/_/g, "")), end: i + text.length };
}

export function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  let nl = false;
  const push = (token: TokenBody) => {
    tokens.push({ ...token, nl });
    nl = false;
  };
  /** True when the last token ends a value, so a "/" is a division. */
  const afterValue = () => {
    const last = tokens[tokens.length - 1];
    if (!last) return false;
    if (last.kind === "num" || last.kind === "str" || last.kind === "template") return true;
    if (last.kind === "regex" || last.kind === "fromAI") return true;
    if (last.kind === "id") {
      // After a dot, a word is a property name, even when it is a keyword: `a.in / 2`.
      const before = tokens[tokens.length - 2];
      if (before?.kind === "op" && (before.value === "." || before.value === "?.")) return true;
      return !REGEX_AFTER_WORD.has(last.value);
    }
    return last.kind === "op" && [")", "]", "}", "++", "--"].includes(last.value);
  };
  while (i < source.length) {
    const ch = source[i] as string;
    if (/\s/.test(ch)) {
      if (ch === "\n" || ch === "\r") nl = true;
      i++;
    } else if (ch === "/" && source[i + 1] === "/") {
      while (i < source.length && source[i] !== "\n") i++;
    } else if (ch === "/" && source[i + 1] === "*") {
      const end = source.indexOf("*/", i + 2);
      if (end === -1) throw new ExpressionError("Unterminated comment");
      if (source.slice(i, end).includes("\n")) nl = true;
      i = end + 2;
    } else if (ch === "$" && FROM_AI_HEAD.test(source.slice(i))) {
      // Its arguments are read as text, not as an expression (see `readFromAI`).
      const { call, end } = readFromAI(source, i);
      push({ kind: "fromAI", call });
      i = end;
    } else if (
      /[0-9]/.test(ch) ||
      (ch === "." && /[0-9]/.test(source[i + 1] ?? "") && !afterValue())
    ) {
      const { value, end } = readNumber(source, i);
      push({ kind: "num", value });
      i = end;
    } else if (ch === '"' || ch === "'") {
      let out = "";
      i++;
      while (i < source.length && source[i] !== ch) {
        if (source[i] === "\\" && i + 1 < source.length) {
          const esc = readEscape(source, i + 1);
          out += esc.text;
          i = esc.next;
        } else {
          out += source[i];
          i++;
        }
      }
      if (source[i] !== ch) throw new ExpressionError("Unterminated string");
      i++;
      push({ kind: "str", value: out });
    } else if (ch === "`") {
      const quasis: string[] = [];
      const sources: string[] = [];
      let current = "";
      i++;
      for (;;) {
        if (i >= source.length) throw new ExpressionError("Unterminated template string");
        const c = source[i] as string;
        if (c === "`") {
          i++;
          break;
        }
        if (c === "\\") {
          const esc = readEscape(source, i + 1);
          current += esc.text;
          i = esc.next;
        } else if (c === "$" && source[i + 1] === "{") {
          const end = findClosingBrace(source, i + 2);
          if (end === -1) throw new ExpressionError("Unterminated template string");
          quasis.push(current);
          current = "";
          sources.push(source.slice(i + 2, end));
          i = end + 1;
        } else {
          current += c;
          i++;
        }
      }
      quasis.push(current);
      push({ kind: "template", quasis, sources });
    } else if (ch === "/" && !afterValue()) {
      let j = i + 1;
      let inClass = false;
      while (j < source.length && (inClass || source[j] !== "/")) {
        if (source[j] === "\n") throw new ExpressionError("Unterminated regular expression");
        if (source[j] === "\\") j++;
        else if (source[j] === "[") inClass = true;
        else if (source[j] === "]") inClass = false;
        j++;
      }
      if (j >= source.length) throw new ExpressionError("Unterminated regular expression");
      const pattern = source.slice(i + 1, j);
      let k = j + 1;
      while (k < source.length && /[a-z]/i.test(source[k] as string)) k++;
      push({ kind: "regex", pattern, flags: source.slice(j + 1, k) });
      i = k;
    } else if (ID_START.test(ch)) {
      let j = i + 1;
      while (j < source.length && ID_PART.test(source[j] as string)) j++;
      push({ kind: "id", value: source.slice(i, j) });
      i = j;
    } else {
      const op = OPERATORS.find(
        (candidate) =>
          source.startsWith(candidate, i) &&
          // "?." followed by a digit is "?" and a number, as in `a?.5:1`.
          !(candidate === "?." && /[0-9]/.test(source[i + 2] ?? "")),
      );
      if (!op) throw new ExpressionError(`Unexpected character "${ch}"`);
      push({ kind: "op", value: op });
      i += op.length;
    }
  }
  push({ kind: "end" });
  return tokens;
}
