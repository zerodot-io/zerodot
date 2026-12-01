// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DATETIME_HELPERS, helpersFor } from "./expression-helpers";

const labels = (value: unknown) => helpersFor(value).map((h) => h.label);

describe("helpersFor", () => {
  it("offers the conversions when the value is not known", () => {
    assert.deepEqual(labels(undefined), ["toString()", "toNumber()", "toBoolean()"]);
    assert.deepEqual(labels(null), ["toString()", "toNumber()", "toBoolean()"]);
  });

  it("offers text methods for text", () => {
    const list = labels("a");
    for (const name of [
      "toString()",
      "includes(",
      "split(",
      "toSnakeCase()",
      "hash(",
      "isEmail()",
    ]) {
      assert.ok(list.includes(name), name);
    }
    assert.ok(!list.includes("map("));
  });

  it("offers number and boolean methods", () => {
    assert.ok(labels(12345).includes("round("));
    assert.ok(labels(12345).includes("isEven()"));
    assert.deepEqual(labels(true).slice(0, 3), ["toString()", "toNumber()", "toBoolean()"]);
    assert.ok(labels(true).includes("isNotEmpty()"));
  });

  it("offers list methods for lists", () => {
    const list = labels([1]);
    for (const name of ["includes(", "map(", "filter(", "sum()", "pluck(", "removeDuplicates("]) {
      assert.ok(list.includes(name), name);
    }
  });

  it("offers object methods for objects", () => {
    const list = labels({ a: 1 });
    for (const name of ["toString()", "keys()", "merge(", "hasField("]) {
      assert.ok(list.includes(name), name);
    }
  });

  it("gives every suggestion a hint key that has a message", async () => {
    const { readFileSync } = await import("node:fs");
    const en = JSON.parse(
      readFileSync(new URL("../../i18n/en.json", import.meta.url), "utf8"),
    ) as Record<string, string>;
    const all = [undefined, "a", 1, true, [1], { a: 1 }].flatMap((v) => helpersFor(v));
    for (const h of [...all, ...DATETIME_HELPERS]) assert.ok(en[h.hint], `${h.label}: ${h.hint}`);
  });

  it("has every message key in every language", async () => {
    const { readFileSync, readdirSync } = await import("node:fs");
    const dir = new URL("../../i18n/", import.meta.url);
    const keys = (file: string) =>
      Object.keys(JSON.parse(readFileSync(new URL(file, dir), "utf8")) as object).filter((k) =>
        k.startsWith("expr_m_"),
      );
    const base = keys("en.json").sort();
    for (const file of readdirSync(dir)) {
      assert.deepEqual(keys(file).sort(), base, file);
    }
  });
});
