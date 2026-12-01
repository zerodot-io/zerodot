// SPDX-License-Identifier: AGPL-3.0-only
import { ExpressionError } from "./errors";

export const FROM_AI_TYPES = ["string", "number", "boolean", "json"] as const;
export type FromAIType = (typeof FROM_AI_TYPES)[number];

/** One `$fromAI(key, description?, type?, defaultValue?)` call. */
export type FromAICall = {
  key: string;
  description: string;
  type: FromAIType;
  /** Set when the call has a fourth argument. The model can then leave the key out. */
  defaultValue?: unknown;
};

/** What the model gives a node that runs as a tool. `$fromAI("key")` reads it. */
export class ToolInput {
  constructor(readonly values: Record<string, unknown>) {}
}

/** The start of a call. The name is not case sensitive. */
export const FROM_AI_HEAD = /^\$fromAI\s*\(/i;
/** A new regex for each use, so no `lastIndex` is shared. */
const fromAIStart = (flags: string) => new RegExp(String.raw`\$fromAI\s*\(\s*`, flags);
const QUOTES = new Set(['"', "'", "`"]);

/**
 * Splits the text between the parentheses at the commas that are not in quotes. A backslash
 * keeps the next character. An argument in quotes loses the quotes and its escapes.
 */
function fromAIArguments(text: string): string[] {
  const args: string[] = [];
  let current = "";
  let quote: string | null = null;
  let escaped = false;
  for (const ch of text) {
    if (escaped) {
      current += ch;
      escaped = false;
    } else if (ch === "\\") {
      escaped = true;
      current += ch;
    } else if (quote !== null) {
      if (ch === quote) quote = null;
      current += ch;
    } else if (QUOTES.has(ch)) {
      quote = ch;
      current += ch;
    } else if (ch === ",") {
      args.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  if (current.trim() !== "" || args.length > 0) args.push(current.trim());
  return args.map((arg) => {
    const first = arg[0];
    if (first !== undefined && QUOTES.has(first) && arg.length >= 2 && arg.endsWith(first)) {
      return arg.slice(1, -1).replace(/\\(['"`\\])/g, "$1");
    }
    return arg;
  });
}

/** The default value of a call, read as its type. A value that does not fit stays text. */
function fromAIDefault(text: string | undefined, type: FromAIType): unknown {
  if (text === undefined) return undefined;
  const json = () => {
    try {
      return JSON.parse(text) as unknown;
    } catch {
      return text;
    }
  };
  switch (type) {
    case "boolean": {
      const lower = text.toLowerCase();
      return lower === "true" ? true : lower === "false" ? false : json();
    }
    case "number":
      return Number.isNaN(Number(text)) ? text : Number(text);
    case "json":
      return json();
    default:
      return text;
  }
}

/**
 * Reads the call that starts at `start` (the "$"). The arguments are text: a key, a description,
 * a type (string, number, boolean or json; any case; default string), and a default value.
 */
export function readFromAI(text: string, start: number): { call: FromAICall; end: number } {
  const sticky = fromAIStart("iy");
  sticky.lastIndex = start;
  const head = sticky.exec(text);
  if (!head) throw new ExpressionError("Expected $fromAI(");
  const argsStart = start + head[0].length;
  let depth = 1;
  let quote: string | null = null;
  let escaped = false;
  let i = argsStart;
  for (; i < text.length && depth > 0; i++) {
    const ch = text[i] as string;
    if (escaped) escaped = false;
    else if (ch === "\\") escaped = true;
    else if (quote !== null) {
      if (ch === quote) quote = null;
    } else if (QUOTES.has(ch)) quote = ch;
    else if (ch === "(") depth++;
    else if (ch === ")") depth--;
  }
  if (depth > 0) {
    throw new ExpressionError(
      `Unbalanced parentheses while parsing $fromAI call: ${text.slice(start)}`,
    );
  }
  const [key = "", description = "", rawType, rawDefault] = fromAIArguments(
    text.slice(argsStart, i - 1),
  );
  const typeText = (rawType ?? "string").trim().toLowerCase() || "string";
  const type = FROM_AI_TYPES.find((name) => name === typeText);
  if (!type) throw new ExpressionError(`Invalid type: ${rawType}`);
  const defaultValue = fromAIDefault(rawDefault, type);
  return {
    call: { key, description, type, ...(defaultValue === undefined ? {} : { defaultValue }) },
    end: i,
  };
}

/**
 * The `$fromAI` calls in a text, found without running it, so the tool can tell the model what to
 * fill before a call. `error` is set (and `invalid` is true) when a call cannot be read.
 */
export function fromAICalls(text: string): {
  calls: FromAICall[];
  invalid: boolean;
  error?: string;
} {
  const calls: FromAICall[] = [];
  for (const match of text.matchAll(fromAIStart("gi"))) {
    try {
      calls.push(readFromAI(text, match.index).call);
    } catch (error) {
      const message = error instanceof ExpressionError ? error.detail : String(error);
      return { calls, invalid: true, error: message };
    }
  }
  return { calls, invalid: false };
}
