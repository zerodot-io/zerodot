// SPDX-License-Identifier: AGPL-3.0-only
import { DateTime } from "luxon";
import { ExpressionError } from "../errors";
import { checkLocale, checkLuxonArgs } from "../validate";
import { type MethodTable, numberArg, textArg } from "./util";

function integer(n: number, name: string): number {
  if (!Number.isInteger(n)) throw new ExpressionError(`${name} needs an integer`);
  return n;
}

export const numberMethods: MethodTable<number> = {
  abs: (n) => Math.abs(n),
  ceil: (n) => Math.ceil(n),
  floor: (n) => Math.floor(n),
  round: (n, args) => {
    const decimals = numberArg(args, 0, 0, "round");
    if (decimals === 0) return Math.round(n);
    if (!Number.isFinite(n) || Math.abs(n) >= 1e15) return n;
    if (/e/i.test(String(n))) {
      // A very big or very small number has no plain digits to move.
      const factor = 10 ** decimals;
      const rounded = Math.round(n * factor) / factor;
      return Number.isFinite(rounded) ? rounded : n;
    }
    return Number(`${Math.round(Number(`${n}e${decimals}`))}e${-decimals}`);
  },
  format: (n, args) => {
    const locale = args[0] === undefined ? "en-US" : textArg(args, 0, "en-US", "format");
    const options = args[1];
    checkLocale(locale);
    checkLuxonArgs("format", [options]);
    try {
      return new Intl.NumberFormat(
        locale,
        options !== null && typeof options === "object"
          ? (options as Intl.NumberFormatOptions)
          : {},
      ).format(n);
    } catch (error) {
      throw new ExpressionError(
        `format: ${error instanceof Error ? error.message : "bad options"}`,
      );
    }
  },
  isEmpty: (n) => n === 0 || Number.isNaN(n),
  isNotEmpty: (n) => !(n === 0 || Number.isNaN(n)),
  isEven: (n) => integer(n, "isEven") % 2 === 0,
  isOdd: (n) => Math.abs(integer(n, "isOdd") % 2) === 1,
  isInteger: (n) => Number.isInteger(n),
  toBoolean: (n) => n !== 0,
  toDateTime: (n, args) => {
    const format = args[0] === undefined ? "ms" : textArg(args, 0, "ms", "toDateTime");
    switch (format) {
      case "ms":
        return DateTime.fromMillis(n);
      case "s":
        return DateTime.fromSeconds(n);
      case "us":
        return DateTime.fromMillis(Math.round(n / 1000));
      case "excel":
        return DateTime.fromMillis(Math.round((n - 25569) * 86400 * 1000), { zone: "utc" });
      default:
        throw new ExpressionError('toDateTime: the format is "ms", "s", "us" or "excel"');
    }
  },
  toString: (n: number, args: unknown[]) => {
    const radix = args[0];
    if (radix === undefined) return String(n);
    if (typeof radix !== "number" || radix < 2 || radix > 36) {
      throw new ExpressionError("toString: the radix is a number from 2 to 36");
    }
    return n.toString(radix);
  },
};

export const booleanMethods: MethodTable<boolean> = {
  isEmpty: () => false,
  isNotEmpty: () => true,
  toNumber: (b) => (b ? 1 : 0),
  toBoolean: (b) => b,
  toString: (b: boolean) => String(b),
};
