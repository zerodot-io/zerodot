// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readComparison, serialize } from "./condition";

const out = (left: string, right: string, op = "==") => serialize({ left, op, right });

describe("serialize", () => {
  it("does not nest a dragged field", () => {
    assert.equal(out("{{ $input.status }}", "ok"), '{{ $input.status == "ok" }}');
    assert.equal(out("{{ $input.a }}", "{{ $input.b }}"), "{{ $input.a == $input.b }}");
  });
  it("keeps numbers, keywords and paths bare", () => {
    assert.equal(out("$input.n", "5", ">"), "{{ $input.n > 5 }}");
    assert.equal(out("$input.n", "true"), "{{ $input.n == true }}");
    assert.equal(out("$input.n", "$input.m"), "{{ $input.n == $input.m }}");
  });
  it("joins mixed text and an expression", () => {
    assert.equal(
      out("$input.x", "Hello {{ $input.name }}"),
      '{{ $input.x == "Hello " + ($input.name) }}',
    );
  });
  it("joins several expressions", () => {
    assert.equal(
      out("{{ $a }} and {{ $b }}", "{{ $c }}{{ $d }}"),
      '{{ ($a) + " and " + ($b) == ($c) + ($d) }}',
    );
  });
  it("quotes text with braces", () => {
    assert.equal(out("$a", "a }} b"), '{{ $a == "a }} b" }}');
    assert.equal(out("$a", "a {{ b"), '{{ $a == "a {{ b" }}');
  });
  it("quotes a quoted path and a bad quoted string", () => {
    assert.equal(out("$a", '"$abc"'), '{{ $a == "$abc" }}');
    assert.equal(out("$a", '"a"b"'), '{{ $a == "\\"a\\"b\\"" }}');
  });
  it("gives nothing for an empty left", () => {
    assert.equal(out("", "x"), undefined);
  });
});

describe("readComparison", () => {
  it("reads a plain comparison", () => {
    assert.deepEqual(readComparison('{{ $input.s == "ok" }}'), {
      left: "{{ $input.s }}",
      op: "==",
      right: "ok",
    });
  });
  it("shows an expression right as a field", () => {
    assert.equal(readComparison("{{ $a == ($input.x) }}")?.right, "{{ ($input.x) }}");
  });
  it("keeps quotes on a string that looks like a path", () => {
    assert.equal(readComparison('{{ $a == "$abc" }}')?.right, '"$abc"');
    assert.equal(readComparison('{{ $a == "5" }}')?.right, '"5"');
  });
  it("round trips", () => {
    const values = [
      '{{ $input.s == "ok" }}',
      "{{ $a > 5 }}",
      '{{ $x == "Hello " + ($input.name) }}',
      '{{ $a == "$abc" }}',
      "{{ $a == ($input.x) }}",
      '{{ ($a) + " and " + ($b) == "x" }}',
    ];
    for (const v of values) {
      const read = readComparison(v);
      assert.ok(read);
      assert.equal(serialize(read), v);
    }
  });
  it("fixes values saved by the old editor", () => {
    const old = readComparison("{{ {{ $input.x }} == 5 }}");
    assert.ok(old);
    assert.equal(serialize(old), "{{ $input.x == 5 }}");
    const old2 = readComparison('{{ $a == "{{ $b }}" }}');
    assert.ok(old2);
    assert.equal(serialize(old2), "{{ $a == $b }}");
  });
  it("ignores other values", () => {
    assert.equal(readComparison(5), null);
    assert.equal(readComparison("hello"), null);
  });
});
