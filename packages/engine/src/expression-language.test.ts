// SPDX-License-Identifier: AGPL-3.0-only
// biome-ignore-all lint/suspicious/noTemplateCurlyInString: the tests write expression text

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { DateTime, Settings } from "luxon";
import { z } from "zod";
import { executeGraph, type NodeEndEvent } from "./execute";
import {
  CustomData,
  ExpressionError,
  evaluateExpression,
  NodeEntry,
  previewScope,
  resolveConfig,
  resolveTemplate,
  templateProblems,
} from "./expression";
import type { Graph } from "./graph";
import { createRegistry, defineNode } from "./node";

const ev = (source: string, scope: Record<string, unknown> = {}) =>
  evaluateExpression(source, scope);
const fails = (source: string, pattern: RegExp, scope: Record<string, unknown> = {}) =>
  assert.throws(
    () => ev(source, scope),
    (error: unknown) => {
      assert.ok(error instanceof ExpressionError, String(error));
      assert.match(error.message, pattern);
      return true;
    },
  );

describe("language: literals and operators", () => {
  it("reads numbers", () => {
    assert.equal(ev("1e3 + 0x10 + .5 + 0b11"), 1000 + 16 + 0.5 + 3);
    assert.equal(ev("1_000"), 1000);
  });

  it("reads strings and escapes", () => {
    assert.equal(ev('"a\\nb"'), "a\nb");
    assert.equal(ev("'it\\'s'"), "it's");
    assert.equal(ev('"\\u0041\\x42\\u{43}"'), "ABC");
  });

  it("reads template strings", () => {
    assert.equal(ev("`a${1 + 2}b${'x'}`"), "a3bx");
    assert.equal(ev("`${`in${1}`}!`"), "in1!");
    assert.equal(ev("`{${'}'}}`"), "{}}");
  });

  it("reads regex literals and tells them from division", () => {
    assert.equal(ev("/a+/i.test('xAAy')"), true);
    assert.equal(ev("'a-b-c'.replace(/-/g, '+')"), "a+b+c");
    assert.equal(ev("10 / 2 / 5"), 1);
    assert.equal(ev("(() => { const a = 8; return a / 2 / 2; })()"), 2);
    assert.equal(ev("[4, 2].map(x => x / 2).join('/')"), "2/1");
    assert.equal(ev("'a/b'.split(/\\//).length"), 2);
    assert.equal(ev("(1 + 3) / 2"), 2);
  });

  it("reads array and object literals", () => {
    assert.deepEqual(ev("[1, ...[2, 3], 4]"), [1, 2, 3, 4]);
    assert.deepEqual(ev("({ a: 1, 'b-c': 2, [1 + 1]: 3 })"), { a: 1, "b-c": 2, 2: 3 });
    assert.deepEqual(ev("(() => { const a = 1; const o = { a, ...{ b: 2 } }; return o; })()"), {
      a: 1,
      b: 2,
    });
  });

  it("does arithmetic with JavaScript rules", () => {
    assert.equal(ev("2 ** 3 ** 2"), 512);
    assert.equal(ev("7 % 4 + 5 - 2 * 3"), 2);
    assert.equal(ev("5 & 3 | 8 ^ 1"), (5 & 3) | (8 ^ 1));
    assert.equal(ev("1 << 3 >> 1 >>> 0"), 4);
    assert.equal(ev("~5"), -6);
    assert.equal(ev("'5' * 2"), 10);
    assert.equal(ev("+'3' + -'1'"), 2);
    assert.equal(ev("'a' + 1 + 2"), "a12");
  });

  it("compares with loose and strict rules", () => {
    assert.equal(ev("1 == '1'"), true);
    assert.equal(ev("1 === '1'"), false);
    assert.equal(ev("null == undefined"), true);
    assert.equal(ev("null === undefined"), false);
    assert.equal(ev("0 != ''"), false);
    assert.equal(ev("1 !== 1"), false);
    assert.equal(ev("'b' > 'a' && 2 >= 2 && 1 < 2 && 1 <= 1"), true);
  });

  it("does logic, ternary, comma and typeof", () => {
    assert.equal(ev("null ?? 0 ?? 1"), 0);
    assert.equal(ev("0 || 'x'"), "x");
    assert.equal(ev("1 && 2"), 2);
    assert.equal(ev("!0"), true);
    assert.equal(ev("true ? 1 : 2"), 1);
    assert.equal(ev("(1, 2, 3)"), 3);
    assert.equal(
      ev("typeof 1 + typeof 'a' + typeof undefined + typeof null + typeof [] + typeof (() => 1)"),
      "numberstringundefinedobjectobjectfunction",
    );
    assert.equal(ev("typeof nothingHere"), "undefined");
    assert.equal(ev("void 5"), undefined);
  });

  it("does in and instanceof", () => {
    assert.equal(ev("'a' in { a: 1 }"), true);
    assert.equal(ev("'b' in { a: 1 }"), false);
    assert.equal(ev("1 in [5, 6]"), true);
    assert.equal(ev("[] instanceof Array"), true);
    assert.equal(ev("({}) instanceof Object"), true);
    assert.equal(ev("/x/ instanceof RegExp"), true);
    assert.equal(ev("new Date() instanceof Date"), true);
    assert.equal(ev("DateTime.now() instanceof DateTime"), true);
    fails("1 instanceof Foo", /not defined/);
  });

  it("does optional chaining", () => {
    const scope = { $x: { a: null, list: [1], fn: null, deep: { v: 2 } } };
    assert.equal(ev("$x.a?.b.c", scope), undefined);
    assert.equal(ev("$x.missing?.b", scope), undefined);
    assert.equal(ev("$x.list?.[0]", scope), 1);
    assert.equal(ev("$x.fn?.()", scope), undefined);
    assert.equal(ev("$x.deep?.v", scope), 2);
    assert.equal(ev("$x.list?.map(n => n + 1)[0]", scope), 2);
    fails("$x.a.b", /Cannot read "b" of null/, scope);
  });

  it("allows comments and many lines", () => {
    assert.equal(ev("1 + // one\n 2 /* two */ + 3"), 6);
    assert.equal(ev("(() => {\n const a = 1\n const b = 2\n return a + b\n})()"), 3);
  });
});

describe("language: functions and statements", () => {
  it("makes arrow functions with defaults, rest and destructuring", () => {
    assert.equal(ev("((a, b = 2) => a + b)(1)"), 3);
    assert.deepEqual(ev("((a, ...r) => r)(1, 2, 3)"), [2, 3]);
    assert.equal(ev("(({ a, b: { c } }) => a + c)({ a: 1, b: { c: 2 } })"), 3);
    assert.equal(ev("(([a, , c = 9]) => a + c)([1, 2])"), 10);
    assert.equal(ev("(x => x * 2)(4)"), 8);
    assert.equal(ev("(() => 5)()"), 5);
  });

  it("makes function expressions and declarations", () => {
    assert.equal(ev("(function (a) { return a + 1; })(1)"), 2);
    assert.equal(
      ev(
        "(() => { function fib(n) { return n < 2 ? n : fib(n - 1) + fib(n - 2); } return fib(10); })()",
      ),
      55,
    );
    assert.equal(ev("(function f(n) { return n ? n + f(n - 1) : 0; })(4)"), 10);
  });

  it("runs let, const and var with destructuring", () => {
    assert.equal(
      ev(
        "(() => { const [a, b] = [1, 2]; let { c, d = 5 } = { c: 3 }; var e = a + b + c + d; return e; })()",
      ),
      11,
    );
    fails("(() => { const a = 1; a = 2; })()", /constant/);
    assert.equal(ev("(() => { let a = 1; { let a = 2; } return a; })()"), 1);
    assert.equal(ev("(() => { if (true) { var v = 3; } return v; })()"), 3);
  });

  it("runs if, loops, break and continue", () => {
    assert.equal(
      ev(
        "(() => { let s = 0; for (let i = 0; i < 5; i++) { if (i === 3) continue; if (i === 4) break; s += i; } return s; })()",
      ),
      3,
    );
    assert.equal(ev("(() => { let s = 0; for (const x of [1, 2, 3]) s += x; return s; })()"), 6);
    assert.equal(
      ev("(() => { let s = ''; for (const k in { a: 1, b: 2 }) s += k; return s; })()"),
      "ab",
    );
    assert.equal(ev("(() => { let i = 0; while (i < 3) i++; return i; })()"), 3);
    assert.equal(ev("(() => { let i = 0; do { i += 2; } while (i < 5); return i; })()"), 6);
    assert.equal(ev("(() => { if (0) return 1; else if (0) return 2; else return 3; })()"), 3);
    assert.equal(
      ev("(() => { for (const [k, v] of Object.entries({ a: 1 })) return k + v; })()"),
      "a1",
    );
  });

  it("keeps a copy of the loop name for each pass", () => {
    assert.deepEqual(
      ev(
        "(() => { const f = []; for (let i = 0; i < 3; i++) f.push(() => i); return f.map(g => g()); })()",
      ),
      [0, 1, 2],
    );
  });

  it("runs try, catch, finally and throw", () => {
    assert.equal(
      ev("(() => { try { throw new Error('x'); } catch (e) { return e.message; } })()"),
      "x",
    );
    assert.equal(ev("(() => { try { return 1; } finally { } })()"), 1);
    assert.equal(
      ev(
        "(() => { let log = ''; try { log += 'a'; throw 1; } catch { log += 'b'; } finally { log += 'c'; } return log; })()",
      ),
      "abc",
    );
    // A failure of the engine can be caught, too.
    assert.equal(ev("(() => { try { null.x; } catch (e) { return 'caught'; } })()"), "caught");
    fails("(() => { throw new Error('boom'); })()", /boom/);
  });

  it("assigns to locals and to made objects, with compound operators", () => {
    assert.equal(ev("(() => { let a = 1; a += 2; a *= 3; a **= 2; a -= 1; return a; })()"), 80);
    assert.equal(ev("(() => { let a = null; a ??= 5; a ||= 6; a &&= 7; return a; })()"), 7);
    assert.equal(ev("(() => { let i = 1; return i++ + ++i; })()"), 4);
    assert.deepEqual(
      ev("(() => { const o = { a: 1 }; o.b = 2; o['c'] = 3; delete o.a; return o; })()"),
      {
        b: 2,
        c: 3,
      },
    );
    assert.deepEqual(ev("(() => { const a = [1]; a[1] = 2; a.push(3); return a; })()"), [1, 2, 3]);
    assert.deepEqual(ev("(() => { let a = 1, b = 2; [a, b] = [b, a]; return [a, b]; })()"), [2, 1]);
    assert.equal(ev("(() => { let a, b; ({ a, b } = { a: 1, b: 2 }); return a + b; })()"), 3);
  });

  it("makes new Date, RegExp, Array, Object, Map, Set and Error", () => {
    assert.equal(ev("new Date(0).toISOString()"), "1970-01-01T00:00:00.000Z");
    assert.equal(ev("new RegExp('a+', 'g').flags"), "g");
    assert.deepEqual(ev("new Array(3).fill(0)"), [0, 0, 0]);
    assert.deepEqual(ev("new Object()"), {});
    assert.equal(
      ev("(() => { const m = new Map([['a', 1]]); m.set('b', 2); return m.get('b') + m.size; })()"),
      4,
    );
    assert.equal(ev("(() => { const s = new Set([1, 1, 2]); s.add(3); return s.size; })()"), 3);
    assert.equal(ev("new Error('x').message"), "x");
    assert.deepEqual(ev("[...new Set([1, 1, 2])]"), [1, 2]);
    fails("new Function('return 1')", /Function|cannot be used/);
    fails("new Foo()", /not defined/);
    fails("new Math()", /cannot be used/);
  });

  it("runs the native methods of a type that are on the list", () => {
    assert.deepEqual(ev("[3, 1, 2].filter(n => n > 1).map(n => n * 2)"), [6, 4]);
    assert.equal(ev("[1, 2, 3].reduce((a, b) => a + b, 0)"), 6);
    assert.equal(ev("[1, 2, 3].find(n => n > 1)"), 2);
    assert.equal(ev("[1, 2, 3].some(n => n > 2) && [1].every(n => n === 1)"), true);
    assert.deepEqual(ev("[[1], [2, [3]]].flat(2)"), [1, 2, 3]);
    assert.deepEqual(ev("[1, 2].flatMap(n => [n, n])"), [1, 1, 2, 2]);
    assert.deepEqual(ev("[3, 1, 2].sort()"), [1, 2, 3]);
    assert.deepEqual(ev("[3, 1, 2].sort((a, b) => b - a)"), [3, 2, 1]);
    assert.equal(ev("[1, 2, 3].at(-1)"), 3);
    assert.deepEqual(ev("[1, 2, 3].entries()"), [
      [0, 1],
      [1, 2],
      [2, 3],
    ]);
    assert.equal(ev("'abc'.padStart(5, '-')"), "--abc");
    assert.equal(ev("(1.005).toFixed(1)"), "1.0");
    assert.deepEqual(ev("'a,b'.split(',')"), ["a", "b"]);
    assert.equal(ev("'Hello'.slice(1, 3) + 'Hello'.substring(3)"), "ello");
  });

  it("changes only the values that the expression made", () => {
    const scope = { $x: { list: [1, 2], o: { a: 1 } } };
    fails("$x.list.push(3)", /Copy it first/, scope);
    fails("$x.o.a = 2", /Cannot change data/, scope);
    fails("$x.o.b = 2", /Cannot change data/, scope);
    fails("delete $x.o.a", /Cannot change data/, scope);
    fails("(() => { const a = { inner: $x.o }; a.inner.a = 5; })()", /Cannot change data/, scope);
    fails("Object.assign($x.o, { a: 2 })", /Object.assign can change only/, scope);
    fails("$x.list.splice(0, 1)", /Copy it first/, scope);
    fails("$x.list.length = 0", /Cannot change data/, scope);
    assert.deepEqual($x(scope), { list: [1, 2], o: { a: 1 } });
    assert.deepEqual(ev("[...$x.list].reverse()", scope), [2, 1]);
    assert.deepEqual(ev("$x.list.reverse()", scope), [2, 1]);
    assert.deepEqual(ev("$x.list.sort((a, b) => b - a)", scope), [2, 1]);
    assert.deepEqual($x(scope), { list: [1, 2], o: { a: 1 } });
    assert.deepEqual(ev("Object.assign({}, $x.o, { b: 2 })", scope), { a: 1, b: 2 });
    assert.deepEqual(
      ev("(() => { const c = [...$x.list]; c.push(3); return c; })()", scope),
      [1, 2, 3],
    );
    assert.equal(
      ev("(() => { const c = $x.list.slice(); c.push(9); return c.length; })()", scope),
      3,
    );
  });
});

const $x = (scope: Record<string, unknown>) => scope.$x;

describe("language: templates", () => {
  it("keeps the type of a whole value and joins text otherwise", () => {
    assert.deepEqual(resolveTemplate("{{ [1, 2] }}", {}), [1, 2]);
    assert.equal(resolveTemplate("a {{ 1 + 1 }} b {{ 'c' }}", {}), "a 2 b c");
  });

  it("does not end a segment at }} in a string or an object", () => {
    assert.equal(resolveTemplate('{{ "}}" }}', {}), "}}");
    assert.equal(resolveTemplate("{{ '}}' + \"{{\" }}", {}), "}}{{");
    assert.deepEqual(resolveTemplate("{{ { a: { b: 1 } } }}", {}), { a: { b: 1 } });
    assert.deepEqual(resolveTemplate("{{ {a:{b:1}}}}", {}), { a: { b: 1 } });
    assert.equal(resolveTemplate("x {{ `}}${1}` }} y", {}), "x }}1 y");
    assert.equal(resolveTemplate("{{ 'a'.replace(/'/g, '') }}|{{ 1 }}", {}), "a|1");
  });

  it("allows many lines", () => {
    assert.equal(resolveTemplate("{{\n  1 +\n  2\n}}", {}), 3);
  });

  it("joins a DateTime and a Date as ISO text", () => {
    Settings.defaultZone = "UTC";
    try {
      const scope = {
        d: DateTime.fromISO("2024-05-06T07:08:09Z", { zone: "utc" }),
        j: new Date(0),
      };
      assert.equal(resolveTemplate("t={{ d }}", scope), "t=2024-05-06T07:08:09.000Z");
      assert.equal(resolveTemplate("t={{ j }}", scope), "t=1970-01-01T00:00:00.000Z");
      assert.equal(ev("'x' + d", scope), "x2024-05-06T07:08:09.000Z");
      assert.equal(ev("JSON.stringify({ d })", scope), '{"d":"2024-05-06T07:08:09.000Z"}');
    } finally {
      Settings.defaultZone = "system";
    }
  });

  it("puts the path on the error of a config value", () => {
    assert.throws(
      () => resolveConfig({ a: ["{{ null.x }}"] }, {}),
      (error: unknown) => error instanceof ExpressionError && error.path === "config.a[0]",
    );
  });
});

describe("language: safety", () => {
  const blocked = [
    "''.constructor.constructor('return process')()",
    "[].map.constructor('return 1')()",
    "({}).__proto__",
    "({}).constructor",
    "[].constructor",
    "(() => 1).constructor",
    "''['constructor']",
    "'cons' + 'tructor'",
    "({})['__pro' + 'to__']",
    "Object.getPrototypeOf({})",
    "Object.getOwnPropertyDescriptor({}, 'a')",
    "Math.constructor",
    "JSON.constructor",
    "Reflect",
    "Proxy",
    "globalThis",
    "process",
    "require('fs')",
    "eval('1')",
    "Function('return 1')()",
    "import('fs')",
    "this.constructor",
    "({}).toString.call",
    "({}).hasOwnProperty('a')",
    "Object.prototype",
    "[].prototype",
    "$jmespath({}, 'constructor')",
    "$jmespath({}, '__proto__')",
    "'a'.__defineGetter__",
  ];
  for (const source of blocked) {
    it(`cannot reach the host: ${source}`, () => {
      let value: unknown;
      try {
        value = ev(source);
      } catch (error) {
        assert.ok(error instanceof ExpressionError, `${source}: ${String(error)}`);
        return;
      }
      // A read that gives nothing is safe, a function or a class is not.
      assert.ok(
        value === undefined || value === null || typeof value === "string",
        `${source} gave ${typeof value}`,
      );
      assert.notEqual(typeof value, "function");
    });
  }

  it("blocks forbidden names in a key and an assignment", () => {
    fails("({ __proto__: 1 })", /not allowed/);
    fails("(() => { const o = {}; o.__proto__ = {}; })()", /not allowed/);
    fails("(() => { const o = {}; o['constructor'] = 1; })()", /not allowed/);
    fails("({ constructor: 1 })", /not allowed/);
  });

  it("does not give names that are not on the list", () => {
    assert.equal(ev("typeof process"), "undefined");
    assert.equal(ev("typeof globalThis"), "undefined");
    assert.equal(ev("typeof Function"), "undefined");
    assert.equal(ev("typeof require"), "undefined");
    assert.equal(ev("typeof eval"), "undefined");
    fails("[1].toLocaleString.call(1)", /not a function/);
  });

  it("does not run a method that is not on the list", () => {
    fails("[].forEach.call([], x => x)", /not a function|Cannot read/);
    fails("'a'.anchor('x')", /not a function/);
    fails("[1].__lookupGetter__('x')", /not allowed/);
  });

  it("does not change what a scope gives", () => {
    const input = { a: { b: 1 }, list: [1, 2, 3] };
    fails("$json.a.b = 2", /Cannot change data/, { $input: input });
    fails("$input.list.push(1)", /Copy it first/, { $input: input });
    fails("$json.list.fill(0)", /Copy it first/, { $input: input });
    fails("(() => { $json.a = 1; })()", /Cannot change data/, { $input: input });
    fails("(() => { $input = 1; })()", /not defined/, { $input: input });
    assert.deepEqual(input, { a: { b: 1 }, list: [1, 2, 3] });
  });

  it("stops an endless loop", () => {
    fails("(() => { while (true) {} })()", /Expression took too long/);
    fails("(() => { for (;;) {} })()", /Expression took too long/);
    fails("(() => { const f = () => f(); return f(); })()", /too deep/);
    fails(
      "(() => { let s = 'ab'; for (let i = 0; i < 40; i++) s += s; return s; })()",
      /too long|took too long|too much memory/,
    );
    fails("[...Array(10)].map(() => [1]).map(() => { while (true) {} })", /took too long/);
  });

  it("cannot catch the step budget with try", () => {
    fails("(() => { try { while (true) {} } catch (e) { return 1; } })()", /took too long/);
  });

  it("limits big values", () => {
    fails("'x'.repeat(1e9)", /too long/);
    fails("'x'.padStart(1e9)", /too long/);
    fails("new Array(1e9)", /too big/);
    fails("numberList(1, 1e9)", /too big/);
    fails("Array.from({ length: 1e9 })", /too big/);
  });

  it("is deep but does not crash the host", () => {
    fails(`${"(".repeat(5000)}1${")".repeat(5000)}`, /too deep/);
    fails(`${"[".repeat(5000)}1${"]".repeat(5000)}`, /too deep/);
  });

  it("does not parse what the language leaves out", () => {
    fails("class A {}", /not allowed|Unexpected/);
    assert.equal(ev("(() => { switch (1) { case 1: return 'a'; } })()"), "a");
    fails("tag`x`", /Tagged/);
    fails("1 +", /Unexpected/);
    fails("(", /Unexpected/);
    fails("'abc", /Unterminated/);
    fails("a ? b", /Expected ":"/);
  });
});

describe("language: globals", () => {
  it("has Math, JSON, Object, Array and Number", () => {
    assert.equal(ev("Math.max(1, 5, 3) + Math.floor(2.7) + Math.PI.toFixed(0)"), "73");
    assert.equal(
      ev("Math.round(2.5) + Math.abs(-1) + Math.pow(2, 3) + Math.sqrt(16)"),
      3 + 1 + 8 + 4,
    );
    assert.ok((ev("Math.random()") as number) < 1);
    assert.deepEqual(ev("JSON.parse('{\"a\":[1]}')"), { a: [1] });
    assert.equal(ev("JSON.stringify({ a: [1] })"), '{"a":[1]}');
    assert.equal(ev("JSON.stringify({ a: 1 }, null, 2)"), '{\n  "a": 1\n}');
    assert.equal(ev("JSON.stringify({ a: 1, b: 2 }, ['a'])"), '{"a":1}');
    assert.equal(
      ev("JSON.stringify({ a: 1 }, (k, v) => typeof v === 'number' ? v + 1 : v)"),
      '{"a":2}',
    );
    fails("JSON.parse('{bad')", /JSON/);
    assert.deepEqual(ev("Object.keys({ a: 1, b: 2 })"), ["a", "b"]);
    assert.deepEqual(ev("Object.values({ a: 1, b: 2 })"), [1, 2]);
    assert.deepEqual(ev("Object.entries({ a: 1 })"), [["a", 1]]);
    assert.deepEqual(ev("Object.fromEntries([['a', 1], ['b', 2]])"), { a: 1, b: 2 });
    assert.deepEqual(ev("Object.assign({ a: 1 }, { b: 2 })"), { a: 1, b: 2 });
    assert.equal(ev("Array.isArray([]) && !Array.isArray({})"), true);
    assert.deepEqual(ev("Array.from('abc')"), ["a", "b", "c"]);
    assert.deepEqual(ev("Array.from({ length: 3 }, (_, i) => i * 2)"), [0, 2, 4]);
    assert.deepEqual(ev("Array.of(1, 2)"), [1, 2]);
    assert.equal(ev("Number.isInteger(5) && Number.isFinite(1) && Number.isNaN(NaN)"), true);
    assert.equal(ev("Number.parseFloat('1.5') + Number.parseInt('2', 10) + Number('3')"), 6.5);
    assert.equal(ev("String(12) + Boolean(0) + parseInt('7') + parseFloat('0.5')"), "12false70.5");
    assert.equal(ev("isNaN('x') && isFinite(1)"), true);
  });

  it("has URI and base64 functions", () => {
    assert.equal(ev("encodeURIComponent('a b&c')"), "a%20b%26c");
    assert.equal(ev("decodeURIComponent('a%20b')"), "a b");
    assert.equal(ev("encodeURI('http://x/a b')"), "http://x/a%20b");
    assert.equal(ev("decodeURI('a%20b')"), "a b");
    assert.equal(ev("btoa('hi')"), "aGk=");
    assert.equal(ev("atob('aGk=')"), "hi");
    fails("decodeURIComponent('%')", /URI/);
  });

  it("has helper functions", () => {
    assert.equal(ev("$if(1 > 0, 'y', 'n')"), "y");
    assert.equal(ev("$ifEmpty('', 'fallback')"), "fallback");
    assert.equal(
      ev("$ifEmpty([], 'f') + $ifEmpty({}, 'g') + $ifEmpty(null, 'h') + $ifEmpty(0, 'i')"),
      "fgh0",
    );
    assert.equal(ev("$ifEmpty('x', 'f')"), "x");
    assert.equal(ev("$max(1, 9, 3) + $min(4, 2, 8)"), 11);
    assert.deepEqual(ev("numberList(2, 5)"), [2, 3, 4, 5]);
    assert.deepEqual(ev("$numberList(3, 1)"), [3, 2, 1]);
    assert.deepEqual(ev("$jmespath({ a: [{ b: 1 }, { b: 2 }] }, 'a[*].b')"), [1, 2]);
    assert.equal(ev("$jmespath($json, 'x.y')", { $input: { x: { y: 5 } } }), 5);
    fails("$jmespath({}, '[')", /jmespath/);
  });

  it("has Map, Set, RegExp and Error methods", () => {
    assert.equal(ev("/(\\d+)-(\\d+)/.exec('10-20')[2]"), "20");
    assert.equal(ev("'a1b22'.match(/\\d+/g).join('|')"), "1|22");
    assert.equal(ev("'2024-05'.match(/(?<y>\\d+)-(\\d+)/).groups.y"), "2024");
    assert.equal(ev("[...'a1b2'.matchAll(/\\d/g)].length"), 2);
    assert.equal(ev("'x'.search(/x/)"), 0);
    assert.deepEqual(ev("[...new Map([['a', 1]]).entries()]"), [["a", 1]]);
    fails("new RegExp('(')", /Invalid|regular/i);
  });

  it("has DateTime, Duration and Interval statics", () => {
    assert.equal(
      ev("DateTime.fromISO('2024-01-02T00:00:00Z', { zone: 'utc' }).toISODate()"),
      "2024-01-02",
    );
    assert.equal(ev("DateTime.fromMillis(0, { zone: 'utc' }).year"), 1970);
    assert.equal(ev("DateTime.utc(2020, 2, 3).toFormat('yyyy/MM/dd')"), "2020/02/03");
    assert.equal(ev("DateTime.fromFormat('05-06-2024', 'dd-MM-yyyy', { zone: 'utc' }).month"), 6);
    assert.equal(ev("Duration.fromObject({ hours: 2 }).as('minutes')"), 120);
    assert.equal(
      ev(
        "Interval.fromDateTimes(DateTime.utc(2020, 1, 1), DateTime.utc(2020, 1, 3)).length('days')",
      ),
      2,
    );
    assert.equal(ev("DateTime.DATE_MED.year"), "numeric");
    assert.equal(ev("Date.parse('1970-01-01T00:00:01Z')"), 1000);
    assert.equal(ev("Date.UTC(1970, 0, 2)"), 86400000);
  });
});

describe("language: text methods", () => {
  it("has the text extensions", () => {
    assert.equal(ev("'héllo'.base64Encode().base64Decode()"), "héllo");
    assert.equal(ev("'hi'.base64Encode()"), "aGk=");
    assert.equal(ev("'a'.concat('b', 1)"), "ab1");
    assert.equal(
      ev("'see https://www.example.com/a/b?x=1 now'.extractDomain()"),
      "www.example.com",
    );
    assert.equal(ev("'mail me@example.com'.extractDomain()"), "example.com");
    assert.equal(ev("'nothing'.extractDomain()"), undefined);
    assert.equal(ev("'contact: ann@x.org, bob'.extractEmail()"), "ann@x.org");
    assert.equal(ev("'go to https://a.com/p?q=1.'.extractUrl()"), "https://a.com/p?q=1");
    assert.equal(ev("'go to https://a.com/p/q?x=1'.extractUrlPath()"), "/p/q");
    assert.equal(ev("'abc'.hash()"), "900150983cd24fb0d6963f7d28e17f72");
    assert.equal(ev("'abc'.hash('sha1')"), "a9993e364706816aba3e25717850c26c9cd0d89d");
    assert.equal(
      ev("'abc'.hash('sha256')"),
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
    assert.equal(
      ev("'abc'.hash('sha224')"),
      "23097d223405d8228642a477bda255b32aadbce4bda0b3f7e36c9da7",
    );
    assert.equal(
      ev("'abc'.hash('sha384')"),
      "cb00753f45a35e8bb5a03d699ac65007272c32ab0eded1631a8b605a43ff5bed8086072ba1e7cc2358baeca134c825a7",
    );
    assert.equal(
      ev("'abc'.hash('sha512')"),
      "ddaf35a193617abacc417349ae20413112e6fa4e89a97ea20a9eeee64b55d39a2192992a274fc1a836ba3c23a3feebbd454d4423643ce80e2a9ac94fa54ca49f",
    );
    assert.equal(
      ev("'abc'.hash('sha3')"),
      "b751850b1a57168a5693cd924b6b096e08f621827444f70d884f5d0240d2712e10e116e9192af3c91a7ec57647e3934057340b4cf408d5a56592f8274eec53f0",
    );
    fails("'abc'.hash('nope')", /unknown algorithm/);
    assert.equal(ev("'example.com'.isDomain() && !'not a domain'.isDomain()"), true);
    assert.equal(ev("'a@b.co'.isEmail() && !'a@b'.isEmail()"), true);
    assert.equal(ev("'12.5'.isNumeric() && !'x1'.isNumeric() && !''.isNumeric()"), true);
    assert.equal(ev("'https://a.com'.isUrl() && !'nope'.isUrl()"), true);
    assert.equal(ev("''.isEmpty() && 'a'.isNotEmpty() && !' '.isEmpty()"), true);
    assert.equal(ev("'abc'.includes('b') && 'abc'.indexOf('c') === 2 && 'abc'.length === 3"), true);
    assert.deepEqual(ev("'{\"a\":1}'.parseJson()"), { a: 1 });
    assert.equal(ev("'{bad'.parseJson()"), undefined);
    assert.equal(ev("'say \"hi\"'.quote()"), '"say \\"hi\\""');
    assert.equal(ev("'a'.quote(\"'\")"), "'a'");
    assert.equal(
      ev("'# Title\\n**bold** and [link](http://x.y) `code`'.removeMarkdown()"),
      "Title\nbold and link code",
    );
    assert.equal(ev("'<p>Hi <b>there</b></p>'.removeTags()"), "Hi there");
    assert.equal(
      ev("'développeur Œuvre Straße'.replaceSpecialChars()"),
      "developpeur OEuvre Strasse",
    );
    assert.equal(ev("'a-b-c'.replace('-', '+')"), "a+b-c");
    assert.equal(ev("'a-b-c'.replaceAll('-', '+')"), "a+b+c");
    assert.equal(
      ev("'0'.toBoolean() === false && 'No'.toBoolean() === false && 'x'.toBoolean()"),
      true,
    );
    assert.equal(ev("'1700000000000'.toDateTime().toMillis()"), 1700000000000);
    assert.equal(ev("'2024-05-06T07:08:09Z'.toDateTime().toUTC().toISODate()"), "2024-05-06");
    assert.equal(
      ev("'Mon, 06 May 2024 07:08:09 GMT'.toDateTime().toMillis()"),
      Date.UTC(2024, 4, 6, 7, 8, 9),
    );
    assert.equal(ev("'2024-05-06 07:08:09'.toDateTime().year"), 2024);
    assert.equal(ev("'Mon, 06 May 2024 07:08:09 +0000'.toDateTime().day"), 6);
    fails("'nope'.toDateTime()", /into a date/);
    assert.equal(ev("'a\"b'.toJsonString()"), '"a\\"b"');
    assert.equal(ev("'12'.toNumber() + 1"), 13);
    assert.equal(ev("'hELLO. wORLD! ok'.toSentenceCase()"), "Hello. World! Ok");
    assert.equal(ev("'Hello World-Foo'.toSnakeCase()"), "hello_world_foo");
    assert.equal(ev("'helloWorld'.toSnakeCase()"), "hello_world");
    assert.equal(ev("'hello wORLD'.toTitleCase()"), "Hello World");
    assert.equal(ev("'  x '.trim() + 'a'.toUpperCase() + 'B'.toLowerCase()"), "xAb");
    assert.equal(ev("'a%20b'.urlDecode()"), "a b");
    assert.equal(ev("'a%2Fb'.urlDecode(true)"), "a/b");
    assert.equal(ev("'a b/c'.urlEncode()"), "a%20b/c");
    assert.equal(ev("'a b/c'.urlEncode(true)"), "a%20b%2Fc");
    assert.equal(ev("'abc'.startsWith('a') && 'abc'.endsWith('c')"), true);
    assert.equal(ev("'abc'.search('c')"), 2);
    assert.equal(ev("'ab'.toString()"), "ab");
  });
});

describe("language: number and boolean methods", () => {
  it("has the number extensions", () => {
    assert.equal(ev("(-1.5).abs() + (1.2).ceil() + (1.8).floor()"), 1.5 + 2 + 1);
    assert.equal(ev("(1.255).round(2)"), 1.26);
    assert.equal(ev("(2.5).round()"), 3);
    assert.equal(ev("(1234567.891).format('en-US')"), "1,234,567.891");
    assert.equal(ev("(0.5).format('en-US', { style: 'percent' })"), "50%");
    assert.equal(ev("(0).isEmpty() && (5).isNotEmpty() && NaN.isEmpty()"), true);
    assert.equal(ev("(4).isEven() && (3).isOdd() && !(3).isEven()"), true);
    fails("(1.5).isEven()", /integer/);
    fails("(1.5).isOdd()", /integer/);
    assert.equal(ev("(3).isInteger() && !(3.5).isInteger()"), true);
    assert.equal(ev("(0).toBoolean() === false && (2).toBoolean()"), true);
    assert.equal(ev("(255).toString(16)"), "ff");
    assert.equal(ev("(1.234).toFixed(1) + (5).toString()"), "1.25");
    assert.equal(ev("(1000).toLocaleString('en-US')"), "1,000");
  });

  it("turns numbers into dates", () => {
    assert.equal(ev("(1700000000000).toDateTime().toMillis()"), 1700000000000);
    assert.equal(ev("(1700000000).toDateTime('s').toMillis()"), 1700000000000);
    assert.equal(ev("(1700000000000000).toDateTime('us').toMillis()"), 1700000000000);
    assert.equal(ev("(45000).toDateTime('excel').toISODate()"), "2023-03-15");
    fails("(1).toDateTime('x')", /format/);
  });

  it("has the boolean extensions", () => {
    assert.equal(ev("true.isEmpty() === false && false.isNotEmpty()"), true);
    assert.equal(ev("true.toNumber() + false.toNumber()"), 1);
    assert.equal(ev("true.toString() + false.toString()"), "truefalse");
    assert.equal(ev("true.toBoolean()"), true);
  });
});

describe("language: list methods", () => {
  it("has the list extensions", () => {
    assert.deepEqual(ev("[1].append(2, 3)"), [1, 2, 3]);
    assert.equal(ev("[1, 2, 3].average()"), 2);
    assert.equal(ev("[1, 5, 3].max() + [4, 2].min()"), 7);
    assert.equal(ev("[1, 2, 3].sum()"), 6);
    fails("[1, 'a'].sum()", /list of numbers/);
    assert.deepEqual(ev("[1, 2, 3, 4, 5].chunk(2)"), [[1, 2], [3, 4], [5]]);
    assert.deepEqual(ev("[1, null, '', undefined, 0, 'a'].compact()"), [1, 0, "a"]);
    assert.deepEqual(ev("[1, 2].concat([3])"), [1, 2, 3]);
    assert.deepEqual(ev("[1, 2, 3].difference([2])"), [1, 3]);
    assert.deepEqual(ev("[1, 2, 3].intersection([2, 3, 4])"), [2, 3]);
    assert.deepEqual(ev("[1, 2].union([2, 3])"), [1, 2, 3]);
    assert.equal(ev("[1, 2, 3].first() + [1, 2, 3].last()"), 4);
    assert.equal(ev("[].isEmpty() && [1].isNotEmpty()"), true);
    assert.equal(
      ev("[1, 2].includes(2) && [1, 2].indexOf(2) === 1 && [1, 2].join('-') === '1-2'"),
      true,
    );
    assert.deepEqual(ev("[{ a: 1, b: 2 }, { a: 3, b: 4 }].pluck('a')"), [1, 3]);
    assert.deepEqual(ev("[{ a: 1, b: 2 }, { a: 3, b: 4 }].pluck('a', 'b')"), [
      [1, 2],
      [3, 4],
    ]);
    assert.ok([1, 2, 3].includes(ev("[1, 2, 3].randomItem()") as number));
    assert.deepEqual(ev("[1, 1, 2, 2, 3].removeDuplicates()"), [1, 2, 3]);
    assert.deepEqual(ev("[1, 1, 2].unique()"), [1, 2]);
    assert.deepEqual(ev("[{ a: 1, b: 1 }, { a: 1, b: 2 }, { a: 2, b: 3 }].removeDuplicates('a')"), [
      { a: 1, b: 1 },
      { a: 2, b: 3 },
    ]);
    assert.deepEqual(ev("[{ a: 1 }, { a: 1 }].removeDuplicates()"), [{ a: 1 }]);
    assert.deepEqual(ev("[{ a: 1, b: 2 }].renameKeys('a', 'x', 'b', 'y')"), [{ x: 1, y: 2 }]);
    assert.deepEqual(ev("[1, 2, 3].reverse()"), [3, 2, 1]);
    assert.deepEqual(ev("[{ k: 'a', v: 1 }, { k: 'b', v: 2 }].smartJoin('k', 'v')"), {
      a: 1,
      b: 2,
    });
    assert.deepEqual(ev("[10, 9, 1].sort()"), [1, 10, 9]);
    assert.deepEqual(ev("['b', 'a'].sort()"), ["a", "b"]);
    assert.deepEqual(ev("[1, 3, 2].sort((a, b) => b - a)"), [3, 2, 1]);
    assert.equal(ev("[1, 'a'].toJsonString()"), '[1,"a"]');
    assert.equal(ev("[1, 'a'].toString()"), '[1,"a"]');
    assert.deepEqual(ev("[1, 2, 3].toSpliced(1, 1)"), [1, 3]);
    assert.deepEqual(ev("[1, 2, 3].findLast(n => n < 3)"), 2);
    assert.equal(ev("[1, 2, 3].findIndex(n => n === 2)"), 1);
    assert.equal(ev("[1, 2, 3].length"), 3);
  });

  it("does not change the list it reads", () => {
    const list = [3, 1, 2];
    assert.deepEqual(ev("$l.reverse()", { $l: list }), [2, 1, 3]);
    assert.deepEqual(ev("$l.sort()", { $l: list }), [1, 2, 3]);
    assert.deepEqual(list, [3, 1, 2]);
  });
});

describe("language: object methods", () => {
  it("has the object extensions", () => {
    assert.deepEqual(ev("({ a: 1, b: null, c: '', d: 0 }).compact()"), { a: 1, d: 0 });
    assert.equal(ev("({ a: 1 }).hasField('a') && !({ a: 1 }).hasField('b')"), true);
    assert.equal(ev("({}).isEmpty() && ({ a: 1 }).isNotEmpty()"), true);
    assert.deepEqual(ev("({ a: 'xay', b: 'zzz' }).keepFieldsContaining('a')"), { a: "xay" });
    assert.deepEqual(ev("({ a: 'xay', b: 'zzz' }).removeFieldsContaining('a')"), { b: "zzz" });
    assert.deepEqual(ev("({ a: 1, b: 2 }).keys()"), ["a", "b"]);
    assert.deepEqual(ev("({ a: 1, b: 2 }).values()"), [1, 2]);
    assert.deepEqual(ev("({ a: 1, n: { x: 1 } }).merge({ a: 2, b: 3, n: { y: 2 } })"), {
      a: 1,
      n: { x: 1 },
      b: 3,
    });
    assert.deepEqual(ev("({ a: 1, b: 2 }).removeField('a')"), { b: 2 });
    assert.equal(ev("({ a: [1] }).toJsonString()"), '{"a":[1]}');
    assert.equal(ev("({ a: 'x y', b: 2 }).urlEncode()"), "a=x%20y&b=2");
  });

  it("lets an own field win over a method of the same name", () => {
    assert.equal(ev("({ keys: 5 }).keys"), 5);
    assert.equal(ev("({ a: 1 }).missing"), undefined);
  });
});

describe("language: DateTime", () => {
  beforeEach(() => {
    Settings.defaultZone = "UTC";
    Settings.now = () => Date.UTC(2024, 4, 15, 10, 30, 0);
  });
  afterEach(() => {
    Settings.defaultZone = "system";
    Settings.now = () => Date.now();
  });

  it("gives $now and $today from the clock", () => {
    assert.equal(ev("$now.toFormat('yyyy-MM-dd')"), "2024-05-15");
    assert.equal(ev("$now.toFormat('yyyy-MM-dd HH:mm')"), "2024-05-15 10:30");
    assert.equal(ev("$today.toISO()"), "2024-05-15T00:00:00.000Z");
    assert.equal(ev("$now.toMillis()"), Date.UTC(2024, 4, 15, 10, 30));
    assert.equal(ev("Date.now()"), Date.UTC(2024, 4, 15, 10, 30));
    assert.equal(ev("new Date().toISOString()"), "2024-05-15T10:30:00.000Z");
    assert.equal(ev("DateTime.now().hour"), 10);
    assert.equal(resolveTemplate("{{ $now }}", {}), "2024-05-15T10:30:00.000Z");
    assert.equal(resolveTemplate("at {{ $now }}", {}), "at 2024-05-15T10:30:00.000Z");
  });

  it("has the luxon properties", () => {
    const p = (name: string) => ev(`$now.${name}`);
    assert.equal(p("year"), 2024);
    assert.equal(p("month"), 5);
    assert.equal(p("day"), 15);
    assert.equal(p("hour"), 10);
    assert.equal(p("minute"), 30);
    assert.equal(p("second"), 0);
    assert.equal(p("millisecond"), 0);
    assert.equal(p("weekday"), 3);
    assert.equal(p("weekNumber"), 20);
    assert.equal(p("quarter"), 2);
    assert.equal(p("monthLong"), "May");
    assert.equal(p("monthShort"), "May");
    assert.equal(p("weekdayLong"), "Wednesday");
    assert.equal(p("weekdayShort"), "Wed");
    assert.equal(p("isInDST"), false);
    assert.equal(p("zoneName"), "UTC");
    assert.equal(p("zone.name"), "UTC");
    assert.equal(p("daysInMonth"), 31);
    assert.equal(p("isInLeapYear"), true);
    assert.equal(typeof p("locale"), "string");
    assert.equal(p("ordinal"), 136);
  });

  it("has the extension methods", () => {
    assert.equal(ev("$now.diffTo('2024-05-10T10:30:00Z')"), 5);
    assert.equal(ev("$now.diffTo(DateTime.utc(2024, 5, 15, 8, 30), 'hours')"), 2);
    assert.equal(ev("$now.diffToNow('days')"), 0);
    assert.equal(ev("DateTime.utc(2024, 5, 14).diffToNow('days')"), -1.4375);
    assert.equal(ev("$now.endOf('day').toISO()"), "2024-05-15T23:59:59.999Z");
    assert.equal(ev("$now.startOf('month').toISODate()"), "2024-05-01");
    assert.equal(ev("$now.equals($now) && !$now.equals($today)"), true);
    assert.equal(ev("$now.hasSame($today, 'day') && !$now.hasSame($today, 'hour')"), true);
    assert.equal(ev("$now.extract()"), 20);
    assert.equal(
      ev("$now.extract('month') + $now.extract('year') + $now.extract('day')"),
      5 + 2024 + 15,
    );
    assert.equal(ev("$now.extract('hour')"), 10);
    assert.equal(ev("$now.format('dd.MM.yyyy')"), "15.05.2024");
    assert.equal(ev("$now.isBetween('2024-01-01', '2025-01-01')"), true);
    assert.equal(ev("$now.isBetween(DateTime.utc(2025, 1, 1), DateTime.utc(2024, 1, 1))"), true);
    assert.equal(ev("$now.isBetween('2024-06-01', '2025-01-01')"), false);
    assert.equal(ev("$now.isEmpty()"), false);
    assert.equal(ev("$now.isNotEmpty()"), true);
    assert.equal(ev("$now.minus(1, 'day').toISODate()"), "2024-05-14");
    assert.equal(ev("$now.minus(30, 'minutes').toFormat('HH:mm')"), "10:00");
    assert.equal(ev("$now.minus(60000).toFormat('HH:mm')"), "10:29");
    assert.equal(ev("$now.minus({ days: 1, hours: 2 }).toFormat('dd HH')"), "14 08");
    assert.equal(ev("$now.plus(1, 'month').toISODate()"), "2024-06-15");
    assert.equal(ev("$now.plus({ weeks: 1 }).toISODate()"), "2024-05-22");
    assert.equal(ev("$now.set({ hour: 1 }).hour"), 1);
    assert.equal(ev("$now.setLocale('de').monthLong"), "Mai");
    assert.equal(ev("$now.setZone('America/New_York').hour"), 6);
    assert.equal(ev("$now.toUTC().hour"), 10);
    assert.equal(ev("$now.toLocal().hour"), 10);
    assert.equal(ev("$now.toISO()"), "2024-05-15T10:30:00.000Z");
    assert.equal(ev("$now.toString()"), "2024-05-15T10:30:00.000Z");
    assert.equal(ev("$now.toSeconds()"), Date.UTC(2024, 4, 15, 10, 30) / 1000);
    assert.equal(ev("$now.toISODate()"), "2024-05-15");
    assert.equal(String(ev("$now.toSQL()")).startsWith("2024-05-15 10:30:00"), true);
    assert.equal(ev("$now.toFormat('yyyy')"), "2024");
    assert.equal(ev("$now.toJSDate().getTime()"), Date.UTC(2024, 4, 15, 10, 30));
    assert.equal(
      ev("$now.toLocaleString({ year: 'numeric', month: 'long' }, { locale: 'en-US' })") ===
        undefined,
      false,
    );
    assert.equal(ev("$now.setLocale('en-US').toLocaleString(DateTime.DATE_MED)"), "May 15, 2024");
    assert.equal(ev("$now.minus(2, 'days').toRelative({ base: $now })"), "2 days ago");
    assert.equal(ev("$now.plus(1, 'hour').diff($now, 'minutes').minutes"), 60);
    assert.equal(ev("$now.until($now.plus(1, 'day')).length('hours')"), 24);
    assert.equal(ev("$now.toObject().hour"), 10);
    fails("$now.minus('x')", /needs a number/);
    fails("$now.plus(1, 'parsec')", /unknown unit/);
    fails("$now.extract('nope')", /unknown unit/);
    fails("$now.diffTo(true)", /needs a date/);
  });

  it("turns a JS Date into a DateTime", () => {
    assert.equal(ev("new Date(0).toDateTime().year"), 1970);
    assert.equal(ev("new Date(86400000).getTime()"), 86400000);
    assert.equal(ev("new Date(0).getFullYear()"), 1970);
    assert.equal(ev("new Date(0).toISOString()"), "1970-01-01T00:00:00.000Z");
    assert.equal(
      ev("(() => { const d = new Date(0); d.setTime(1000); return d.getTime(); })()"),
      1000,
    );
    fails("$d.setTime(5)", /Copy it first/, { $d: new Date(0) });
  });

  it("reads Duration and Interval", () => {
    assert.equal(ev("Duration.fromObject({ hours: 1, minutes: 30 }).toFormat('h:mm')"), "1:30");
    assert.equal(ev("Duration.fromObject({ hours: 1 }).hours"), 1);
    assert.equal(ev("$now.until($now.plus(1, 'hour')).toISO().length > 5"), true);
  });
});

describe("variables in a plain scope", () => {
  it("reads $json, $binary and $itemIndex from $item and $index", () => {
    const scope = { $item: { n: 7, binary: { f: 1 } }, $index: 3, $input: [{ n: 1 }] };
    assert.equal(ev("$json.n", scope), 7);
    assert.deepEqual(ev("$binary", scope), { f: 1 });
    assert.equal(ev("$itemIndex", scope), 3);
    assert.equal(ev("$json.n", { $input: [{ n: 1 }, { n: 2 }] }), 1);
    assert.equal(ev("$json.n", { $input: { n: 4 } }), 4);
    assert.deepEqual(ev("$binary", { $input: { n: 4 } }), {});
    assert.equal(ev("$itemIndex", {}), 0);
    assert.equal(ev("$runIndex + $nodeVersion", {}), 1);
  });

  it("reads $input as raw data and with the helpers", () => {
    const scope = { $input: [{ n: 1, binary: { b: 2 } }, { n: 2 }] };
    assert.equal(ev("$input.length", scope), 2);
    assert.equal(ev("$input[1].n", scope), 2);
    assert.deepEqual(ev("$input", scope), scope.$input);
    assert.deepEqual(ev("$input.all()", scope), [
      { json: { n: 1, binary: { b: 2 } }, binary: { b: 2 } },
      { json: { n: 2 } },
    ]);
    assert.deepEqual(ev("$input.first().json", scope), { n: 1, binary: { b: 2 } });
    assert.deepEqual(ev("$input.last()", scope), { json: { n: 2 } });
    assert.deepEqual(ev("$input.item", scope), {
      json: { n: 1, binary: { b: 2 } },
      binary: { b: 2 },
    });
    assert.deepEqual(ev("$input.item.json.n", { $input: { n: 3 } }), 3);
    assert.deepEqual(ev("$input.params", { $parameter: { a: 1 }, $input: {} }), { a: 1 });
    assert.deepEqual(ev("$input.all(0, 0).length", { $input: { a: 1 } }), 1);
    assert.equal(ev("$input.body.name", { $input: { body: { name: "Ann" } } }), "Ann");
    // The raw value of an input named `item` stays readable.
    assert.equal(ev("$input.item.name", { $input: { item: { name: "Ann" }, index: 0 } }), "Ann");
    assert.equal(ev("$input.first()", { $input: { first: 1 } }) !== 1, true);
  });

  it("reads other nodes with $('Name')", () => {
    const scope = {
      $item: { a: 1 },
      $index: 1,
      $node: {
        Fetch: new NodeEntry([{ n: 1 }, { n: 2 }], { url: "x" }),
        One: { data: { v: 9 } },
      },
    };
    assert.equal(ev("$('Fetch').all().length", scope), 2);
    assert.equal(ev("$('Fetch').first().json.n", scope), 1);
    assert.equal(ev("$('Fetch').last().json.n", scope), 2);
    assert.equal(ev("$('Fetch').item.json.n", scope), 2);
    assert.equal(ev("$('Fetch').itemMatching(0).json.n", scope), 1);
    assert.equal(ev("$('Fetch').isExecuted", scope), true);
    assert.deepEqual(ev("$('Fetch').params", scope), { url: "x" });
    assert.equal(ev("$('One').item.json.v", { $node: scope.$node }), 9);
    assert.equal(ev("$('Missing').isExecuted", scope), false);
    fails("$('Missing').first()", /Node "Missing" has not run/, scope);
    fails("$('Missing').item", /has not run/, scope);
    fails("$('Fetch').itemMatching(5)", /no item 5/, scope);
    fails("$(5)", /name of a node/, scope);
    assert.equal(ev("$node['Fetch'].json.n", scope), 1);
    assert.equal(ev("$node.Fetch.json.n", scope), 1);
    assert.deepEqual(ev("$node['Fetch'].data", scope), [{ n: 1 }, { n: 2 }]);
    assert.equal(ev("$node.One.json.v", scope), 9);
    assert.equal(ev("$node['One'].data.v", scope), 9);
  });

  it("reads $execution, $workflow and the rest", () => {
    const scope = {
      $run: { id: "r1", startedAt: "" },
      $execution: {
        id: "r1",
        mode: "test",
        resumeUrl: "u",
        resumeFormUrl: "",
        customData: new CustomData(new Map()),
      },
      $workflow: { id: "w", name: "Flow", active: true },
      $prevNode: { name: "A", outputIndex: 1, runIndex: 2 },
      $parameter: { x: 1 },
      $runIndex: 4,
      $nodeVersion: 2,
    };
    assert.equal(ev("$execution.id + $execution.mode + $execution.resumeUrl", scope), "r1testu");
    assert.equal(ev("$exec.id", scope), "r1");
    assert.equal(ev("$workflow.name + $workflow.active + $workflow.id", scope), "Flowtruew");
    assert.equal(ev("$prevNode.name + $prevNode.outputIndex + $prevNode.runIndex", scope), "A12");
    assert.equal(ev("$parameter.x + $runIndex + $nodeVersion", scope), 7);
    // A plain scope with only `$run` still gives `$execution.id`.
    assert.equal(ev("$execution.id", { $run: { id: "z", startedAt: "" } }), "z");
    assert.equal(ev("$execution.mode", { $run: { id: "z", startedAt: "" } }), "production");
  });

  it("stores custom data of the run", () => {
    const store = new Map<string, string>();
    const scope = { $execution: { id: "r", customData: new CustomData(store) } };
    ev("$execution.customData.set('a', 'x')", scope);
    ev("$execution.customData.setAll({ b: 'y', c: 1 })", scope);
    assert.equal(ev("$execution.customData.get('a')", scope), "x");
    assert.deepEqual(ev("$execution.customData.getAll()", scope), { a: "x", b: "y", c: "1" });
    assert.equal(ev("$execution.customData.get('none')", scope), undefined);
    fails("$execution.customData.set('k', { a: 1 })", /must be text/, scope);
    fails("$execution.customData.set('', 'v')", /must be text/, scope);
    for (let i = 0; i < 100; i++) store.set(`k${i}`, "v");
    fails("$execution.customData.set('new', 'v')", /at most 100/, scope);
    ev("$execution.customData.set('k1', 'ok')", scope);
  });

  it("fails clearly on names this product does not have", () => {
    for (const name of ["$secrets", "$response", "$request", "$pageCount"]) {
      fails(`${name}.x`, new RegExp(`\\${name} is not available`));
    }
  });

  it("reads $fromAI and $vars as before", () => {
    assert.equal(ev("$vars.a", { $vars: { a: 1 } }), 1);
  });

  it("builds a preview scope", () => {
    const scope = previewScope({
      input: { a: 1 },
      variables: { v: 2 },
      outputs: { Fetch: [{ id: 5 }] },
    });
    assert.equal(ev("$json.a + $vars.v + $itemIndex + $runIndex", scope), 3);
    assert.equal(ev("$execution.id + $execution.mode", scope), "run_previewtest");
    assert.equal(ev("$('Fetch').first().json.id", scope), 5);
    assert.equal(ev("$node.Fetch.data[0].id", scope), 5);
    assert.deepEqual(ev("$parameter", scope), {});
    assert.equal(ev("$prevNode.name", scope), "");
    assert.equal(typeof ev("$workflow.name", scope), "string");
    assert.equal(typeof ev("$now", scope), "string");
    assert.deepEqual(ev("$node.Fetch", scope), { data: [{ id: 5 }] });
  });
});

describe("templateProblems", () => {
  const known = (name: string) => name.startsWith("$") && name !== "$secrets";
  it("knows locals, globals and helpers", () => {
    const text = [
      "{{ [1, 2].map(n => n * 2).filter((x, i) => x > i) }}",
      "{{ (() => { const a = 1; let { b, c: [d] } = $json; for (const k of [1]) { var z = k; } try { } catch (e) { e.message } return a + b + d + z; })() }}",
      "{{ Math.max(1, 2) + JSON.stringify({}) + DateTime.now().year + numberList(1, 2).length }}",
      "{{ $('Node').first().json.a + $if(true, 1, 2) + $now.year }}",
      "{{ ((a, { b }, ...rest) => a + b + rest.length)(1, { b: 2 }) }}",
      "{{ function named(n) { return n ? named(n - 1) : 0; } }}",
    ].join("\n");
    assert.deepEqual(templateProblems(text, known), []);
  });

  it("reports unknown names, bad syntax and unavailable names", () => {
    assert.deepEqual(templateProblems("{{ foo + $secrets.x }}", known), [
      '"{{ foo + $secrets.x }}" reads "foo", which does not exist',
      '"{{ foo + $secrets.x }}" reads "$secrets", which does not exist',
    ]);
    assert.match(templateProblems("{{ 1 + }}", known)[0] ?? "", /Unexpected/);
    assert.match(templateProblems("a {{ 1", known)[0] ?? "", /Missing/);
    assert.deepEqual(templateProblems("{{ [1].map(n => m) }}", known).length, 1);
    assert.deepEqual(templateProblems("no expression", known), []);
  });
});

describe("cache", () => {
  it("gives the same result for the same source many times", () => {
    for (let i = 0; i < 700; i++) assert.equal(ev(`${i} + 1`), i + 1);
    assert.equal(ev("1 + 1"), 2);
    assert.equal(ev("1 + 1"), 2);
  });
});

// ---- run-level variables

const probe = defineNode({
  type: "test.probe",
  label: "Probe",
  category: "core",
  icon: "CircleIcon",
  config: z.object({ value: z.unknown() }),
  defaultConfig: { value: null },
  ports: { in: ["in"], out: ["out", "other"] },
  outPorts: () => ["out", "other"],
  run: ({ config }) => ({ port: "out", data: config.value }),
});
const probeTrigger = defineNode({
  type: "trigger.test",
  label: "Trigger",
  category: "trigger",
  icon: "CircleIcon",
  config: z.object({}),
  defaultConfig: {},
  ports: { in: [], out: ["out"] },
  run: ({ input }) => ({ port: "out", data: input }),
});
const registry = createRegistry([probeTrigger, probe]);

const gnode = (id: string, type: string, config: Record<string, unknown> = {}) => ({
  id,
  type,
  name: id,
  position: { x: 0, y: 0 },
  config,
  credentialId: null,
  pinned: null,
  onError: "fail" as const,
});
const gedge = (from: string, to: string, fromPort = "out") => ({
  id: `${from}-${to}`,
  from,
  fromPort,
  to,
  toPort: "in",
});

async function runGraph(graph: Graph, extra: Partial<Parameters<typeof executeGraph>[0]> = {}) {
  const events: NodeEndEvent[] = [];
  const result = await executeGraph({
    graph,
    registry,
    triggerInput: { n: 5, items: [{ id: 1 }, { id: 2 }] },
    mode: "production",
    signal: new AbortController().signal,
    hooks: [{ afterNode: (e) => void events.push(e) }],
    sleep: async () => {},
    ...extra,
  });
  return { result, events };
}
const outputOf = (events: NodeEndEvent[], id: string) =>
  events.find((e) => e.node.id === id && e.status === "succeeded")?.output;

describe("variables in a run", () => {
  it("gives $json, $execution, $workflow, $prevNode, $runIndex, $parameter and $('Name')", async () => {
    const graph: Graph = {
      schema: 1,
      nodes: [
        gnode("t", "trigger.test"),
        gnode("a", "test.probe", { value: { v: "{{ $json.n }}" } }),
        gnode("b", "test.probe", {
          value: {
            json: "{{ $json.v }}",
            mode: "{{ $execution.mode }}",
            id: "{{ $execution.id }}",
            wf: "{{ $workflow.name }}|{{ $workflow.id }}|{{ $workflow.active }}",
            prev: "{{ $prevNode.name }}/{{ $prevNode.outputIndex }}/{{ $prevNode.runIndex }}",
            run: "{{ $runIndex }}",
            version: "{{ $nodeVersion }}",
            param: "{{ $parameter.value.json }}",
            other: "{{ $('a').first().json.v }}",
            params: "{{ $('a').params.value.v }}",
            paired: "{{ $('a').item.json.v }}",
            ex: "{{ $('t').isExecuted }}",
            no: "{{ $('zzz').isExecuted }}",
            now: "{{ $now.year > 2000 }}",
            resume: "{{ $execution.resumeUrl }}",
            idx: "{{ $itemIndex }}",
            input: "{{ $input.first().json.v }}",
            all: "{{ $input.all().length }}",
            nodejson: "{{ $node['a'].json.v }}",
          },
        }),
      ],
      edges: [gedge("t", "a"), gedge("a", "b")],
    };
    const { result, events } = await runGraph(graph, {
      mode: "test",
      run: { id: "run-9", startedAt: "" },
      workflow: { id: "wf-1", name: "My flow", active: true },
    });
    assert.equal((await result).status, "succeeded", JSON.stringify(events.map((e) => e.error)));
    assert.deepEqual(outputOf(events, "b"), {
      json: 5,
      mode: "test",
      id: "run-9",
      wf: "My flow|wf-1|true",
      prev: "a/0/0",
      run: 0,
      version: 1,
      param: "{{ $json.v }}",
      other: 5,
      params: "{{ $json.n }}",
      paired: 5,
      ex: true,
      no: false,
      now: true,
      resume: "",
      idx: 0,
      input: 5,
      all: 1,
      nodejson: 5,
    });
  });

  it("uses production mode by default, and gives the output index of a port", async () => {
    const graph: Graph = {
      schema: 1,
      nodes: [
        gnode("t", "trigger.test"),
        gnode("a", "test.probe", { value: 1 }),
        gnode("b", "test.probe", { value: "{{ $execution.mode }}-{{ $prevNode.outputIndex }}" }),
      ],
      edges: [gedge("t", "a"), gedge("a", "b", "out")],
    };
    const { events } = await runGraph(graph);
    assert.equal(outputOf(events, "b"), "production-0");
  });

  it("keeps custom data for the whole run", async () => {
    const graph: Graph = {
      schema: 1,
      nodes: [
        gnode("t", "trigger.test"),
        gnode("a", "test.probe", { value: "{{ $execution.customData.set('k', 'v1') }}" }),
        gnode("b", "test.probe", { value: "{{ $execution.customData.get('k') }}" }),
      ],
      edges: [gedge("t", "a"), gedge("a", "b")],
    };
    const { events } = await runGraph(graph);
    assert.equal(outputOf(events, "b"), "v1");
  });

  it("fails a node with a clear error for a value of a node that did not run", async () => {
    const graph: Graph = {
      schema: 1,
      nodes: [
        gnode("t", "trigger.test"),
        gnode("a", "test.probe", { value: "{{ $('zzz').first() }}" }),
      ],
      edges: [gedge("t", "a")],
    };
    const { result, events } = await runGraph(graph);
    assert.equal((await result).status, "failed");
    assert.match(
      events.find((e) => e.node.id === "a")?.error?.message ?? "",
      /Node "zzz" has not run/,
    );
  });

  it("does not change the input of a node", async () => {
    const graph: Graph = {
      schema: 1,
      nodes: [
        gnode("t", "trigger.test"),
        gnode("a", "test.probe", { value: "{{ $json.items.push(1) }}" }),
      ],
      edges: [gedge("t", "a")],
    };
    const { result } = await runGraph(graph);
    assert.equal((await result).status, "failed");
  });
});
