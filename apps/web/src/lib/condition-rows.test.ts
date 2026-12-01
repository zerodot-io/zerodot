// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { evaluateExpression } from "@zerodot/engine";
import {
  blankRow,
  isCondition,
  normalizeCondition,
  readCondition,
  readRow,
  rowText,
  writeCondition,
} from "./condition-rows";

const row = (left: string, op: string, right: string) => ({ ...blankRow(), left, op, right });

describe("rowText", () => {
  it("writes a comparison", () => {
    assert.equal(rowText(row("$input.a", "==", "200")), "{{ $input.a == 200 }}");
    assert.equal(rowText(row("$input.a", "==", "paid")), '{{ $input.a == "paid" }}');
  });
  it("does not wrap a dragged value again", () => {
    assert.equal(
      rowText(row("{{ $input.status }}", "==", "{{ $input.other }}")),
      "{{ $input.status == $input.other }}",
    );
  });
  it("keeps a path with a node name bare", () => {
    assert.equal(
      rowText(row("$input.a", "==", '$node["Get orders"].data.x')),
      '{{ $input.a == $node["Get orders"].data.x }}',
    );
  });
  it("is empty for a row with no left value", () => {
    assert.equal(rowText(blankRow()), "");
  });
  it("gives mixed text a join that the engine reads", () => {
    const text = rowText(row("$input.a", "==", "Hello {{ $input.name }}"));
    assert.equal(
      evaluateExpression(text.slice(3, -3), { $input: { a: "Hello Bo", name: "Bo" } }),
      true,
    );
  });
});

describe("readRow", () => {
  it("gives the saved text back when the row is not edited", () => {
    for (const text of [
      "{{ $input.a == 200 }}",
      '{{ $input.a == "123" }}',
      "{{ ($input.total) > 100 }}",
      "{{ $input.a == 'x' }}",
      '{{ $input.a == "$abc" }}',
    ]) {
      const read = readRow(text);
      assert.equal(read.kind, "compare", text);
      assert.equal(rowText(read), text);
    }
  });
  it("writes a text that looks like a number with its quotes after an edit", () => {
    const read = readRow('{{ $input.a == "123" }}');
    assert.ok(read.kind === "compare");
    assert.equal(rowText({ ...read, source: undefined, op: "!=" }), '{{ $input.a != "123" }}');
  });
  it("keeps an expression with && or || as raw text", () => {
    const text = "{{ ($a) > 1 && b == 2 }}";
    const read = readRow(text);
    assert.equal(read.kind, "raw");
    assert.equal(rowText(read), text);
  });
  it("makes a blank row for nothing", () => {
    assert.equal(readRow(undefined).kind, "compare");
    assert.equal(rowText(readRow("")), "");
  });
});

describe("isCondition", () => {
  it("accepts nothing, expressions and groups of text", () => {
    assert.equal(isCondition(undefined), true);
    assert.equal(isCondition(""), true);
    assert.equal(isCondition("{{ $a == 1 }}"), true);
    assert.equal(isCondition("{{ $a == 1 && $b }}"), true);
    assert.equal(isCondition({ combinator: "or", conditions: ["{{ $a }}"] }), true);
  });
  it("rejects the rest", () => {
    assert.equal(isCondition("plain"), false);
    assert.equal(isCondition(true), false);
    assert.equal(isCondition({ combinator: "xor", conditions: [] }), false);
    assert.equal(isCondition({ combinator: "and", conditions: [true] }), false);
  });
});

describe("writeCondition", () => {
  const a = row("$input.a", "==", "1");
  const b = row("$input.b", "==", "2");
  it("writes nothing, one expression, or a group", () => {
    assert.equal(writeCondition([blankRow()], "and"), undefined);
    assert.deepEqual(writeCondition([a, b], "or"), {
      combinator: "or",
      conditions: ["{{ $input.a == 1 }}", "{{ $input.b == 2 }}"],
    });
  });
  it("leaves out a blank row, so an and group is not always false", () => {
    assert.equal(writeCondition([a, blankRow()], "and"), "{{ $input.a == 1 }}");
  });
  it("reads a group back", () => {
    const state = readCondition({ combinator: "or", conditions: ["{{ $a == 1 }}", "{{ $b }}"] });
    assert.equal(state.combinator, "or");
    assert.deepEqual(
      state.rows.map((r) => r.kind),
      ["compare", "raw"],
    );
  });
});

describe("normalizeCondition", () => {
  it("does not change a good value", () => {
    assert.equal(normalizeCondition("{{ $input.a == 1 }}").changed, false);
    assert.equal(normalizeCondition(undefined).changed, false);
    assert.equal(normalizeCondition("{{ $a == 1 && $b }}").changed, false);
    assert.equal(
      normalizeCondition({ combinator: "and", conditions: ["{{ $a == 1 }}", "{{ $b == 2 }}"] })
        .changed,
      false,
    );
  });
  it("repairs values from an older version", () => {
    assert.deepEqual(normalizeCondition("{{ {{ $input.x }} == 5 }}"), {
      changed: true,
      next: "{{ $input.x == 5 }}",
    });
    assert.deepEqual(normalizeCondition('{{ $a == "{{ $b }}" }}'), {
      changed: true,
      next: "{{ $a == $b }}",
    });
  });
});
