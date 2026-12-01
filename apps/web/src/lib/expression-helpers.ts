// SPDX-License-Identifier: AGPL-3.0-only

export type HelperSuggestion = { label: string; insert: string; hint: string };

/** The message key of a hint: "expr_m_" and the name in snake case, for example "to_date_time". */
const key = (name: string) => `expr_m_${name}`;

/** A method with no arguments: `name()`. */
const call = (name: string, hint = key(name.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`))) => ({
  label: `${name}()`,
  insert: `${name}()`,
  hint,
});
/** A method that takes arguments: `name(`. The caret goes after the bracket. */
const open = (name: string, hint = key(name.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`))) => ({
  label: `${name}(`,
  insert: `${name}(`,
  hint,
});
/** A property of a value, with no brackets. */
const prop = (
  name: string,
  hint = key(`p_${name.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`)}`),
) => ({
  label: name,
  insert: name,
  hint,
});

const TO_TEXT = { label: "toString()", insert: "toString()", hint: "expr_hint_to_text" };
const TO_NUMBER = { label: "toNumber()", insert: "toNumber()", hint: "expr_hint_to_number" };
const TO_BOOLEAN = { label: "toBoolean()", insert: "toBoolean()", hint: "expr_hint_to_boolean" };
const INCLUDES = { label: "includes(", insert: "includes(", hint: "expr_hint_has_value" };
const CONVERSIONS = [TO_TEXT, TO_NUMBER, TO_BOOLEAN];

const STRING = [
  ...CONVERSIONS,
  INCLUDES,
  open("startsWith"),
  open("endsWith"),
  open("indexOf"),
  open("slice"),
  open("substring"),
  open("split"),
  open("replace"),
  open("replaceAll"),
  open("match"),
  open("search"),
  open("padStart"),
  open("padEnd"),
  open("concat"),
  call("trim"),
  call("toLowerCase"),
  call("toUpperCase"),
  call("toSentenceCase"),
  call("toSnakeCase"),
  call("toTitleCase"),
  call("base64Encode"),
  call("base64Decode"),
  call("extractDomain"),
  call("extractEmail"),
  call("extractUrl"),
  call("extractUrlPath"),
  open("hash"),
  call("isDomain"),
  call("isEmail"),
  call("isNumeric"),
  call("isUrl"),
  call("isEmpty"),
  call("isNotEmpty"),
  call("parseJson"),
  open("quote"),
  call("removeMarkdown"),
  call("removeTags"),
  call("replaceSpecialChars"),
  call("toDateTime"),
  call("toJsonString"),
  open("urlDecode"),
  open("urlEncode"),
];

const NUMBER = [
  ...CONVERSIONS,
  call("abs"),
  call("ceil"),
  call("floor"),
  open("round"),
  open("format", key("format_number")),
  call("isEmpty"),
  call("isNotEmpty"),
  call("isEven"),
  call("isOdd"),
  call("isInteger"),
  open("toDateTime"),
  open("toFixed"),
  open("toLocaleString"),
];

const BOOLEAN = [...CONVERSIONS, call("isEmpty"), call("isNotEmpty")];

const ARRAY = [
  TO_TEXT,
  INCLUDES,
  open("indexOf"),
  open("join"),
  open("slice"),
  open("concat"),
  open("map"),
  open("filter"),
  open("find"),
  open("findIndex"),
  open("some"),
  open("every"),
  open("reduce"),
  open("flat"),
  open("flatMap"),
  open("append"),
  call("average"),
  call("max"),
  call("min"),
  call("sum"),
  open("chunk"),
  call("compact"),
  open("difference"),
  open("intersection"),
  open("union"),
  call("first"),
  call("last"),
  call("isEmpty"),
  call("isNotEmpty"),
  open("pluck"),
  call("randomItem"),
  open("removeDuplicates"),
  open("unique"),
  open("renameKeys"),
  call("reverse"),
  open("smartJoin"),
  open("sort"),
  open("toSpliced"),
  call("toJsonString"),
];

const OBJECT = [
  TO_TEXT,
  call("compact", key("compact_fields")),
  open("hasField"),
  call("isEmpty"),
  call("isNotEmpty"),
  open("keepFieldsContaining"),
  open("removeFieldsContaining"),
  call("keys"),
  call("values"),
  open("merge"),
  open("removeField"),
  call("toJsonString"),
  call("urlEncode", key("url_encode_object")),
];

/** The members of a DateTime, such as `$now`. */
export const DATETIME_HELPERS: HelperSuggestion[] = [
  prop("year"),
  prop("month"),
  prop("day"),
  prop("hour"),
  prop("minute"),
  prop("second"),
  prop("millisecond"),
  prop("weekday"),
  prop("weekNumber"),
  prop("quarter"),
  prop("zone"),
  prop("isInDST", key("p_is_in_dst")),
  prop("locale"),
  prop("monthLong"),
  prop("monthShort"),
  prop("weekdayLong"),
  prop("weekdayShort"),
  open("diffTo"),
  open("diffToNow"),
  open("endOf"),
  open("startOf"),
  open("equals"),
  open("hasSame"),
  open("extract"),
  open("format", key("format_date")),
  open("isBetween"),
  call("isEmpty"),
  call("isNotEmpty"),
  open("minus"),
  open("plus"),
  open("set"),
  open("setLocale"),
  open("setZone"),
  call("toISO", key("to_iso")),
  call("toISODate", key("to_iso_date")),
  call("toSQL", key("to_sql")),
  open("toFormat"),
  call("toLocal"),
  call("toUTC", key("to_utc")),
  open("toLocaleString"),
  call("toMillis"),
  call("toSeconds"),
  call("toRelative"),
  call("toJSDate", key("to_js_date")),
  TO_TEXT,
];

/**
 * The expression helpers that fit a value, for the list after a dot. A value that is not known
 * yet (no sample data) gets the three conversions. The engine allows the same set. Dates have
 * no JSON form, so `DATETIME_HELPERS` is for `$now` and `$today`.
 */
export function helpersFor(value: unknown): HelperSuggestion[] {
  if (value === undefined || value === null) return CONVERSIONS;
  if (typeof value === "string") return STRING;
  if (typeof value === "number") return NUMBER;
  if (typeof value === "boolean") return BOOLEAN;
  if (Array.isArray(value)) return ARRAY;
  return OBJECT;
}
