// SPDX-License-Identifier: AGPL-3.0-only
import { md5, sha1 } from "@noble/hashes/legacy.js";
import { sha224, sha256, sha384, sha512 } from "@noble/hashes/sha2.js";
import { sha3_224, sha3_256, sha3_384, sha3_512 } from "@noble/hashes/sha3.js";
import { DateTime } from "luxon";
import { ExpressionError } from "../errors";
import { type MethodTable, parseDateText, stringify, textArg } from "./util";

const HASHES: Record<string, (data: Uint8Array) => Uint8Array> = {
  md5,
  sha1,
  sha224,
  sha256,
  sha384,
  sha512,
  sha3: sha3_512,
  "sha3-224": sha3_224,
  "sha3-256": sha3_256,
  "sha3-384": sha3_384,
  "sha3-512": sha3_512,
};

const toHex = (bytes: Uint8Array) =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");

const URL_PATTERN = /(?:[a-z][a-z0-9+.-]*:\/\/|www\.)[^\s<>"'`]+/i;
const EMAIL_PATTERN = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/;
const DOMAIN_PATTERN =
  /^(?=.{1,253}$)(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,63}$/;

function findUrl(text: string): URL | undefined {
  const match = URL_PATTERN.exec(text);
  if (!match) return undefined;
  const raw = match[0].replace(/[.,;:!?)\]}]+$/, "");
  try {
    return new URL(/^www\./i.test(raw) ? `http://${raw}` : raw);
  } catch {
    return undefined;
  }
}

function isUrlText(text: string): boolean {
  try {
    const url = new URL(text);
    return url.host !== "" || /^(mailto|tel|data|file):/i.test(text);
  } catch {
    return false;
  }
}

const SPECIAL: Record<string, string> = {
  ß: "ss",
  æ: "ae",
  Æ: "AE",
  œ: "oe",
  Œ: "OE",
  ø: "o",
  Ø: "O",
  đ: "d",
  Đ: "D",
  ł: "l",
  Ł: "L",
  þ: "th",
  Þ: "Th",
  ð: "d",
  Ð: "D",
};

const words = (text: string): string[] =>
  text
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word !== "");

function toNumber(text: string): number {
  const number = text.trim() !== "" ? Number(text) : Number.NaN;
  if (Number.isNaN(number)) {
    throw new ExpressionError(`Cannot turn ${JSON.stringify(text)} into a number`);
  }
  return number;
}

export function removeMarkdown(text: string): string {
  return text
    .replace(/```[^\n]*\n([\s\S]*?)```/g, "$1")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/<[^>]+>/g, "")
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/^\s{0,3}>\s?/gm, "")
    .replace(/^\s*[-*+]\s+/gm, "")
    .replace(/^\s*\d+\.\s+/gm, "")
    .replace(/^\s*([-*_]\s*){3,}$/gm, "")
    .replace(/(\*\*|__)(.*?)\1/g, "$2")
    .replace(/(\*|_)(.*?)\1/g, "$2")
    .replace(/~~(.*?)~~/g, "$1")
    .replace(/`([^`]*)`/g, "$1")
    .trim();
}

export const stringMethods: MethodTable<string> = {
  base64Encode: (s) => {
    const bytes = new TextEncoder().encode(s);
    let binary = "";
    for (const byte of bytes) binary += String.fromCharCode(byte);
    return btoa(binary);
  },
  base64Decode: (s) => {
    try {
      const binary = atob(s);
      return new TextDecoder().decode(Uint8Array.from(binary, (c) => c.charCodeAt(0)));
    } catch {
      throw new ExpressionError("The text is not valid base64");
    }
  },
  concat: (s, args) => s + args.map(stringify).join(""),
  extractDomain: (s) => {
    const url = findUrl(s);
    if (url) return url.hostname;
    const email = EMAIL_PATTERN.exec(s);
    return email ? email[0].split("@")[1] : undefined;
  },
  extractEmail: (s) => EMAIL_PATTERN.exec(s)?.[0],
  extractUrl: (s) => {
    const match = URL_PATTERN.exec(s);
    return match ? match[0].replace(/[.,;:!?)\]}]+$/, "") : undefined;
  },
  extractUrlPath: (s) => {
    const url = findUrl(s);
    return url ? url.pathname : undefined;
  },
  hash: (s, args, ctx) => {
    if (s.length > 1_000_000) throw new ExpressionError("hash: the text is longer than 1 MB");
    ctx.charge(s.length >> 4);
    const name = textArg(args, 0, "md5", "hash").toLowerCase();
    const hasher = Object.hasOwn(HASHES, name) ? HASHES[name] : undefined;
    if (!hasher) throw new ExpressionError(`hash: unknown algorithm "${name}"`);
    return toHex(hasher(new TextEncoder().encode(s)));
  },
  isDomain: (s) => DOMAIN_PATTERN.test(s),
  isEmail: (s) => /^[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$/.test(s),
  isNumeric: (s) => s.trim() !== "" && Number.isFinite(Number(s)),
  isUrl: (s) => isUrlText(s),
  isEmpty: (s) => s === "",
  isNotEmpty: (s) => s !== "",
  parseJson: (s, _args, ctx) => {
    try {
      return ctx.ownDeep(JSON.parse(s) as unknown);
    } catch {
      return undefined;
    }
  },
  quote: (s, args) => {
    const mark = textArg(args, 0, '"', "quote");
    return `${mark}${s.replaceAll(mark, `\\${mark}`)}${mark}`;
  },
  removeMarkdown: (s) => removeMarkdown(s),
  removeTags: (s) => s.replace(/<[^>]*>/g, ""),
  replaceSpecialChars: (s) =>
    s
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .replace(/[ßæÆœŒøØđĐłŁþÞðÐ]/g, (c) => SPECIAL[c] ?? c)
      .normalize("NFC"),
  toBoolean: (s) => !new Set(["0", "false", "no"]).has(s.trim().toLowerCase()),
  toDateTime: (s, args) => {
    if (args[0] !== undefined) {
      const format = textArg(args, 0, "", "toDateTime");
      if (format.length > 100) throw new ExpressionError("toDateTime: the format is too long");
      const dt = DateTime.fromFormat(s, format);
      if (!dt.isValid) throw new ExpressionError(`Cannot read ${JSON.stringify(s)} as ${format}`);
      return dt;
    }
    const parsed = parseDateText(s);
    if (!parsed) throw new ExpressionError(`Cannot turn ${JSON.stringify(s)} into a date`);
    return parsed;
  },
  toJsonString: (s) => JSON.stringify(s),
  toNumber: (s) => toNumber(s),
  toSentenceCase: (s) =>
    s
      .toLowerCase()
      .replace(/(^\s*|[.!?]\s+)(\p{L})/gu, (_m, lead: string, c: string) => lead + c.toUpperCase()),
  toSnakeCase: (s) =>
    words(s)
      .map((word) => word.toLowerCase())
      .join("_"),
  toTitleCase: (s) =>
    s.replace(
      /\p{L}[^\s]*/gu,
      (word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase(),
    ),
  toString: (s: string) => s,
  urlDecode: (s, args) => {
    const all = args[0] === true;
    try {
      return all ? decodeURIComponent(s) : decodeURI(s);
    } catch {
      throw new ExpressionError("The text is not valid for urlDecode");
    }
  },
  urlEncode: (s, args) => (args[0] === true ? encodeURIComponent(s) : encodeURI(s)),
};
