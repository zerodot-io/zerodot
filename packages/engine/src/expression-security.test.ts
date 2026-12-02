// SPDX-License-Identifier: AGPL-3.0-only
// biome-ignore-all lint/suspicious/noTemplateCurlyInString: the tests write expression text
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Settings } from "luxon";
import { z } from "zod";
import { executeGraph, type NodeEndEvent } from "./execute";
import {
  BUDGET,
  ExpressionBudget,
  ExpressionError,
  evaluateExpression,
  resolveTemplate,
  StrictRecord,
} from "./expression";
import { GLOBALS } from "./expression/globals";
import type { Graph } from "./graph";
import { createRegistry, defineNode } from "./node";

type Limits = { deadlineMs?: number; maxSteps?: number; budget?: ExpressionBudget };
const ev = (source: string, scope: Record<string, unknown> = {}, limits?: Limits) =>
  evaluateExpression(source, scope, limits);
const fails = (source: string, pattern: RegExp, scope: Record<string, unknown> = {}) =>
  assert.throws(
    () => ev(source, scope),
    (error: unknown) => {
      assert.ok(error instanceof ExpressionError, String(error));
      assert.match(error.message, pattern);
      return true;
    },
  );

describe("host objects stay hidden", () => {
  it("shows no keys of a host object", () => {
    assert.deepEqual(ev("Object.values(Object.assign)"), []);
    assert.deepEqual(ev("Object.entries(Math.max)"), []);
    assert.deepEqual(ev("Object.keys(Math)"), []);
    assert.deepEqual(ev("Object.keys($now)"), []);
    assert.deepEqual(ev("Object.keys(new Map([[1, 2]]))"), []);
    assert.deepEqual(ev("({ ...Math.max })"), {});
    assert.deepEqual(ev("({ ...$now })"), {});
    assert.equal(ev("(() => { const { ...r } = Math.max; return typeof r.impl; })()"), "undefined");
    assert.equal(ev("$jmespath(Math.max, 'impl')"), null);
    assert.equal(ev("$jmespath({ d: $now }, 'd') === $now.toISO()"), true);
    assert.equal(ev("(() => { let n = 0; for (const k in Math.max) n++; return n; })()"), 0);
    fails("JSON.stringify(Math.max)", /function/);
    fails("JSON.stringify({ f: () => 1 })", /function/);
    fails("Object.assign(Math.round, { x: 1 })", /Object.assign can change only/);
    fails("Object.assign(Math, { round: 1 })", /Object.assign can change only/);
    fails("Object.assign(new Map(), { a: 1 })", /Object.assign can change only/);
  });

  it("does not run a function that comes from data", () => {
    fails("$f()", /not a function/, { $f: () => 1 });
    fails("[1].map($f)", /not a function|This is not/, { $f: () => 1 });
  });

  it("freezes the globals", () => {
    assert.ok(Object.isFrozen(GLOBALS));
    for (const value of Object.values(GLOBALS)) {
      if (value !== null && typeof value === "object") assert.ok(Object.isFrozen(value));
    }
  });

  it("does not let one expression change what the next one reads", () => {
    const attack = `(() => {
      const assign = Object.values(Object.assign)[1];
      if (assign) assign([Math, { round: 1 }], { isOwned: () => true });
      try { Object.assign(Math.round, { impl: 1 }); } catch (e) {}
      try { Math.members = {}; } catch (e) {}
      return 1;
    })()`;
    try {
      ev(attack);
    } catch {
      // The attack may fail. The next evaluation must still be correct.
    }
    assert.equal(ev("Math.round(2.5)"), 3);
    const victim = {
      $credentials: new StrictRecord("Credential", {
        c: new StrictRecord("Field of credential", { key: "sk_live" }),
      }),
    };
    assert.equal(ev('$credentials["c"].key', victim), "sk_live");
  });
});

describe("custom data per evaluation", () => {
  it("does not share custom data between plain scopes", () => {
    ev("$execution.customData.set('leak', 'a')", {});
    assert.deepEqual(ev("$execution.customData.getAll()", {}), {});
  });
});

describe("limits", () => {
  it("stops on a time limit", () => {
    assert.throws(
      () => ev("(() => { while (true) {} })()", {}, { deadlineMs: 30, maxSteps: 1e12 }),
      /took too long/,
    );
  });

  it("stops big work in native functions", () => {
    const started = Date.now();
    assert.throws(() =>
      ev(
        "(() => { const a = []; for (let i = 0; i < 100; i++) a.push('x'.repeat(1e6)); return a.length; })()",
      ),
    );
    assert.throws(() =>
      ev(
        "(() => { let s = 'x'.repeat(2e6); for (let i = 0; i < 40; i++) s = s.split('').join(''); return 1; })()",
      ),
    );
    assert.ok(Date.now() - started < 5000);
  });

  it("has no Interval splitting", () => {
    fails("$now.until($now.plus(1, 'day')).splitBy({ milliseconds: 1 })", /not a function/);
    fails("$now.until($now.plus(1, 'day')).divideEqually(10000000)", /not a function/);
  });

  it("checks zones and locales", () => {
    assert.equal(ev("DateTime.utc(2024, 1, 1).setZone('Europe/Paris').hour"), 1);
    assert.equal(ev("DateTime.utc(2024, 1, 1).setZone('UTC+5').hour"), 5);
    assert.equal(ev("DateTime.utc(2024, 1, 1).setZone('local').isValid"), true);
    fails("$now.setZone('x'.repeat(1000))", /not a time zone/);
    fails("$now.setZone('Nope/Zone')", /not a time zone/);
    fails("DateTime.fromISO('2024-01-01', { zone: 'Nope/Zone' })", /not a time zone/);
    fails("$now.setLocale('x'.repeat(100))", /language code/);
    fails("$now.setLocale('not a locale')", /language code|not a language/);
    fails("(5).format('zz-???')", /language/);
    fails("(5).toLocaleString('not a locale')", /language/);
    assert.equal(ev("(1234.5).format('de-DE')"), "1.234,5");
  });
});

describe("regular expressions are linear", () => {
  it("does not freeze on a bad pattern", () => {
    const started = Date.now();
    assert.equal(ev(`/(a+)+$/.test('${"a".repeat(5000)}b')`), false);
    assert.equal(ev(`new RegExp('(a|aa)+$').test('${"a".repeat(5000)}b')`), false);
    assert.ok(Date.now() - started < 3000);
  });

  it("says when a pattern is not supported", () => {
    fails("/(a)\\1/.test('aa')", /not supported/);
    fails("/a(?=b)/.test('ab')", /not supported/);
    fails("new RegExp('(?<=a)b')", /not supported/);
    fails("/a/d.test('a')", /not supported/);
  });

  it("does the normal regex work", () => {
    assert.equal(ev("/A/i.test('a')"), true);
    assert.equal(ev("/^b/m.test('a\\nb')"), true);
    assert.equal(ev("/a.b/s.test('a\\nb')"), true);
    assert.equal(ev("'a1b22'.replace(/(\\d+)/g, '<$1>')"), "a<1>b<22>");
    assert.equal(ev("'a1b22'.replace(/\\d+/g, m => m * 2)"), "a2b44");
    assert.equal(ev("'a-b'.replace(/(?<x>a)-(?<y>b)/, '$<y>-$<x>')"), "b-a");
    assert.equal(ev("'a-b'.replace(/(?<x>a)/, (m, x, off, str, g) => g.x + off)"), "a0-b");
    assert.equal(ev("'a,b;c'.split(/[,;]/).join('|')"), "a|b|c");
    assert.equal(ev("'abc'.split(/(b)/).join('|')"), "a|b|c");
    assert.equal(ev("'a1b2'.match(/\\d/g).join('')"), "12");
    assert.equal(ev("'ab'.match(/x/)"), null);
    assert.equal(ev("'x1'.match(/(?<n>\\d)/).groups.n"), "1");
    assert.equal(ev("[...'a1b2'.matchAll(/\\d/g)].map(m => m.index).join()"), "1,3");
    assert.equal(ev("'ab'.search(/b/)"), 1);
    assert.equal(ev("'a.b'.replaceAll(/\\./g, '-')"), "a-b");
    assert.deepEqual(
      ev(
        "(() => { const r = /a/g; const out = []; let m; while ((m = r.exec('aXa'))) out.push(m.index); return out; })()",
      ),
      [0, 2],
    );
    assert.equal(ev("/x/g.toString()"), "/x/g");
    assert.equal(ev("/x/gi.flags + /x/.source"), "gix");
    fails("'a'.replaceAll(/a/, 'b')", /g flag/);
    assert.equal(ev("'aXb'.replace('X', '-')"), "a-b");
  });
});

describe("credential values", () => {
  const scope = () => ({
    $credentials: new StrictRecord("Credential", {
      c: new StrictRecord('Field of credential "c"', { token: "sk_secret_value" }),
    }),
  });
  const token = '$credentials["c"].token';

  it("allows the whole value and joining with text", () => {
    assert.equal(ev(token, scope()), "sk_secret_value");
    assert.equal(ev(`"Bearer " + ${token}`, scope()), "Bearer sk_secret_value");
    assert.equal(ev(`${token} + "!"`, scope()), "sk_secret_value!");
    assert.equal(ev(`\`Bearer \${${token}}\``, scope()), "Bearer sk_secret_value");
    assert.equal(resolveTemplate(`Bearer {{ ${token} }}`, scope()), "Bearer sk_secret_value");
    assert.equal(ev(`${token} || "x"`, scope()), "sk_secret_value");
  });

  const blocked = [
    `${token}.split("").join(" ")`,
    `${token}.hash()`,
    `[...${token}].reverse().join("")`,
    `${token}.length`,
    `${token}[0]`,
    `${token} == "x"`,
    `${token} === "x"`,
    `${token}.toUpperCase()`,
    `("a" + ${token}).split("")`,
    `("a" + ${token}).length`,
    `\`a\${${token}}\`.split("")`,
    `String(${token})`,
    `JSON.stringify(${token})`,
    `JSON.stringify([${token}])`,
    `Object.keys(${token})`,
    `typeof ${token}`,
    `!${token}`,
    `-${token}`,
    `${token} > "a"`,
    `(() => { const [a] = ${token}; return a; })()`,
    `(x => x)(${token})`,
    `${token}.constructor`,
    `[${token}]`,
    `({ a: ${token} })`,
    `(() => ${token})()`,
    `(() => { return ${token}; })()`,
    `(() => { const o = {}; o.a = ${token}; })()`,
    `\`\${[${token}]}\`.split("")`,
    `[${token}] + ""`,
    `String([${token}])`,
    `[${token}].toString()`,
    `({ a: ${token} }).toJsonString()`,
    `"x".concat([${token}])`,
    `[${token}].unique()`,
    `({ a: ${token} }).keepFieldsContaining("s")`,
    `[${token}].difference(["a"])`,
    `(() => { throw ${token}; })()`,
    `({})[${token}]`,
  ];
  for (const source of blocked) {
    it(`blocks ${source}`, () => {
      fails(source, /A credential value can only be used whole or joined with text/, scope());
    });
  }
});

describe("results", () => {
  it("turns values into data", () => {
    Settings.defaultZone = "UTC";
    const realNow = Settings.now;
    Settings.now = () => 1_700_000_000_000;
    try {
      assert.equal(ev("$now"), ev("$now.toISO()"));
      assert.equal(ev("new Date(0)"), "1970-01-01T00:00:00.000Z");
      assert.equal(ev("Duration.fromObject({ hours: 1 })"), "PT1H");
      assert.deepEqual(ev("new Map([['a', 1]])"), { a: 1 });
      assert.deepEqual(ev("new Set([1, 2])"), [1, 2]);
      assert.equal(ev("/x/g"), "/x/g");
      assert.deepEqual(ev("({ d: new Date(0), l: [new Set([1])] })"), {
        d: "1970-01-01T00:00:00.000Z",
        l: [[1]],
      });
    } finally {
      Settings.defaultZone = "system";
      Settings.now = realNow;
    }
  });

  it("does not give out a function or a host object", () => {
    fails("({ f: () => 1 })", /function/);
    fails("[() => 1]", /function/);
    fails("Math.max", /function/);
    fails("Math", /function/);
    fails("$execution.customData", /function/);
    fails("({ a: { b: [Math.round] } })", /function/);
    fails("(() => { const o = {}; o.self = o; return o; })()", /refers to itself|too big/);
  });

  it("keeps a result that needs no change as the same object", () => {
    const data = { a: [1, { b: 2 }] };
    assert.equal(ev("$input", { $input: data }), data);
  });
});

describe("shapes of the current item", () => {
  it("gives the input and the first element as they are", () => {
    assert.equal(ev("$json", { $input: "abc" }), "abc");
    assert.equal(ev("$json", { $input: 7 }), 7);
    assert.equal(ev("$json", { $input: null }), null);
    assert.equal(ev("$json", { $input: [9, 8] }), 9);
    assert.equal(ev("$json", { $input: ["a"] }), "a");
    assert.deepEqual(ev("$json", { $input: [{ a: 1 }, { a: 2 }] }), { a: 1 });
    assert.deepEqual(ev("$json", { $input: { a: 1 } }), { a: 1 });
    assert.equal(ev("$json > 5", { $input: [9], $item: 9, $index: 0 }), true);
    assert.equal(ev("$json", { $item: 0, $input: [1] }), 0);
  });

  it("wraps items with json", () => {
    assert.deepEqual(ev("$input.all()", { $input: [1, 2] }), [{ json: 1 }, { json: 2 }]);
    assert.deepEqual(ev("$input.first()", { $input: ["a"] }), { json: "a" });
    assert.deepEqual(ev("$input.last()", { $input: [{ a: 1 }, { a: 2 }] }), { json: { a: 2 } });
    assert.deepEqual(ev("$input.item", { $input: 5 }), { json: 5 });
    assert.deepEqual(ev("$input.all()", { $input: { a: 1 } }), [{ json: { a: 1 } }]);
    assert.equal(ev("$input.first()", { $input: [] }), undefined);
    assert.deepEqual(ev("$node.A.data", { $node: { A: { data: [1, 2] } } }), [1, 2]);
  });

  it("reads a data key with the name of a method when it is not called", () => {
    assert.equal(ev("$input.first", { $input: { first: 5 } }), 5);
    assert.equal(ev("$input.last", { $input: { last: "z" } }), "z");
    assert.deepEqual(ev("$input.all", { $input: { all: [1] } }), [1]);
    assert.deepEqual(ev("$input.first()", { $input: { first: 5 } }), { json: { first: 5 } });
    assert.equal(ev("$input.item.name", { $input: { item: { name: "a" } } }), "a");
    assert.deepEqual(ev("$input.params", { $input: { params: { p: 1 } } }), { p: 1 });
  });
});

describe("words after a dot", () => {
  const input = { in: 200, of: 4, do: 2, new: 2, case: 2, delete: 2, return: 2, typeof: 8 };
  it("reads a keyword as a name, and still divides", () => {
    for (const [word, value] of Object.entries(input)) {
      assert.equal(ev(`$json.${word} / 2`, { $input: input }), value / 2, word);
      assert.equal(ev(`$json?.${word} / 2`, { $input: input }), value / 2, word);
    }
    assert.equal(
      resolveTemplate("{{ $json.in / 2 }}|{{ $json.return / 2 }}", { $input: input }),
      "100|1",
    );
    assert.equal(ev("'a/b'.split(/\\//).length"), 2);
  });
});

describe("one read of a target", () => {
  it("works out the object and key once", () => {
    assert.deepEqual(
      ev("(() => { let i = 0; const a = [1, 2, 3]; a[i++] += 10; return [i, a]; })()"),
      [1, [11, 2, 3]],
    );
    assert.deepEqual(ev("(() => { let i = 0; const a = [1, 2, 3]; a[i++]++; return [i, a]; })()"), [
      1,
      [2, 2, 3],
    ]);
    assert.deepEqual(
      ev("(() => { let i = 0; const o = { a: null }; o[(i++, 'a')] ??= 5; return [i, o.a]; })()"),
      [1, 5],
    );
  });
});

describe("time and speed", () => {
  it("has one $now in an evaluation", () => {
    assert.equal(ev("$now.plus(1, 'days').diffTo($now, 'days')"), 1);
    assert.equal(ev("$now === $now"), true);
  });

  it("reads $json in a big list fast", () => {
    const input = Array.from({ length: 100_000 }, (_, i) => ({ i }));
    const started = Date.now();
    for (let k = 0; k < 3000; k++) assert.equal(ev("$json.i", { $input: input }), 0);
    assert.ok(Date.now() - started < 1000, `${Date.now() - started} ms`);
  });
});

describe("language details", () => {
  it("lets a finally return replace a throw", () => {
    assert.equal(ev("(() => { try { throw 1; } finally { return 2; } })()"), 2);
    assert.equal(ev("(() => { try { return 1; } finally { return 2; } })()"), 2);
    fails("(() => { try { while (true) {} } finally { return 2; } })()", /took too long/);
  });

  it("reads dates from text", () => {
    assert.equal(ev("'1700000000'.toDateTime().toMillis()"), 1700000000000);
    assert.equal(ev("'1700000000000'.toDateTime().toMillis()"), 1700000000000);
    assert.equal(ev("'01/02/2024'.toDateTime().year"), 2024);
    assert.equal(ev("'Jan 2, 2024'.toDateTime().day"), 2);
    assert.equal(ev("'03-04-2024'.toDateTime('dd-MM-yyyy').month"), 4);
    fails("'x'.toDateTime('dd-MM-yyyy')", /Cannot read/);
  });

  it("does safe math", () => {
    assert.equal(ev("(1e21).round(2)"), 1e21);
    assert.equal(ev("(1.255).round(2)"), 1.26);
    assert.equal(ev("[].average()"), 0);
    assert.deepEqual(ev("({ a: 1, n: { x: 1 } }).merge({ n: { y: 2 } })"), { a: 1, n: { x: 1 } });
  });

  it("parses more of JavaScript", () => {
    assert.equal(ev("1..toString()"), "1");
    assert.equal(
      ev(
        "(() => { switch (2) { case 1: return 'a'; case 2: case 3: return 'b'; default: return 'c'; } })()",
      ),
      "b",
    );
    assert.equal(ev("(() => { switch (9) { case 1: return 'a'; default: return 'c'; } })()"), "c");
    assert.equal(
      ev(
        "(() => { let s = ''; switch (1) { case 1: s += 'a'; case 2: s += 'b'; break; case 3: s += 'c'; } return s; })()",
      ),
      "ab",
    );
    assert.equal(
      ev(
        "(() => { let n = 0; outer: for (const a of [1, 2]) { for (const b of [1, 2]) { if (b === 2) continue outer; if (a === 2) break outer; n++; } } return n; })()",
      ),
      1,
    );
    assert.equal(ev("(() => { let k; for (k in { a: 1 }) {} return k; })()"), "a");
    assert.equal(ev("(() => { let k; for (k of [5, 6]) {} return k; })()"), 6);
    fails("null ?? 1 || 2", /brackets/);
    fails("1 || 2 ?? 3", /brackets/);
    assert.equal(ev("(null ?? 1) || 2"), 1);
    fails("-2 ** 2", /brackets/);
    assert.equal(ev("(-2) ** 2"), 4);
    assert.equal(ev("2 ** -2"), 0.25);
  });

  it("fails on a name that is not declared", () => {
    fails("nothingHere + 1", /"nothingHere" is not defined/);
    fails("arguments", /not defined/);
    assert.equal(ev("typeof nothingHere"), "undefined");
    assert.equal(ev("$fromPackage"), undefined);
    assert.equal(ev("$fromPackage ?? 1"), 1);
  });
});

// ---- a node that reads expressions itself sees the custom data of the run

const writer = defineNode({
  type: "test.writer",
  label: "Writer",
  category: "core",
  icon: "CircleIcon",
  config: z.object({ value: z.unknown() }),
  defaultConfig: { value: null },
  ports: { in: ["in"], out: ["out"] },
  run: ({ config }) => ({ port: "out", data: config.value }),
});
const reader = defineNode({
  type: "test.reader",
  label: "Reader",
  category: "core",
  icon: "CircleIcon",
  config: z.object({}),
  defaultConfig: {},
  ports: { in: ["in"], out: ["out"] },
  run: ({ scope }) => ({
    port: "out",
    data: {
      got: resolveTemplate("{{ $execution.customData.get('k') }}", scope),
      json: resolveTemplate("{{ $json }}", { ...scope, $item: 3, $index: 0 }),
    },
  }),
});
const trig = defineNode({
  type: "trigger.test",
  label: "Trigger",
  category: "trigger",
  icon: "CircleIcon",
  config: z.object({}),
  defaultConfig: {},
  ports: { in: [], out: ["out"] },
  run: ({ input }) => ({ port: "out", data: input }),
});

describe("custom data in a node", () => {
  it("reaches the expressions that a node runs", async () => {
    const n = (id: string, type: string, config: Record<string, unknown> = {}) => ({
      id,
      type,
      name: id,
      position: { x: 0, y: 0 },
      config,
      credentialId: null,
      pinned: null,
      onError: "fail" as const,
    });
    const e = (from: string, to: string) => ({
      id: `${from}-${to}`,
      from,
      fromPort: "out",
      to,
      toPort: "in",
    });
    const graph: Graph = {
      schema: 1,
      nodes: [
        n("t", "trigger.test"),
        n("w", "test.writer", { value: "{{ $execution.customData.set('k', 'v9') }}" }),
        n("r", "test.reader"),
      ],
      edges: [e("t", "w"), e("w", "r")],
    };
    const events: NodeEndEvent[] = [];
    const result = await executeGraph({
      graph,
      registry: createRegistry([trig, writer, reader]),
      triggerInput: {},
      mode: "production",
      signal: new AbortController().signal,
      hooks: [{ afterNode: (event) => void events.push(event) }],
      sleep: async () => {},
    });
    assert.equal(result.status, "succeeded");
    assert.deepEqual(events.find((x) => x.node.id === "r")?.output, { got: "v9", json: 3 });
  });
});

describe("encoders of a credential value", () => {
  const scope = () => ({
    $credentials: new StrictRecord("Credential", {
      c: new StrictRecord('Field of credential "c"', { user: "ann", password: "pa55word" }),
    }),
  });
  const basic = '"Basic " + btoa($credentials["c"].user + ":" + $credentials["c"].password)';

  it("makes Basic auth and reports the encoded text", () => {
    const seen: string[] = [];
    const value = evaluateExpression(basic, scope(), { onSecret: (v) => seen.push(v) });
    assert.equal(value, `Basic ${btoa("ann:pa55word")}`);
    assert.deepEqual(seen, [btoa("ann:pa55word")]);
    const other: string[] = [];
    assert.equal(
      evaluateExpression('$credentials["c"].password.base64Encode()', scope(), {
        onSecret: (v) => other.push(v),
      }),
      btoa("pa55word"),
    );
    assert.deepEqual(other, [btoa("pa55word")]);
    assert.equal(
      ev('encodeURIComponent("x " + $credentials["c"].password)', scope()),
      "x%20pa55word",
    );
    assert.equal(ev('encodeURI($credentials["c"].password)', scope()), "pa55word");
    assert.equal(ev('$credentials["c"].password.urlEncode(true)', scope()), "pa55word");
  });

  it("still blocks other use of an encoded value", () => {
    const r = /A credential value can only be used whole or joined with text/;
    fails('$credentials["c"].password.base64Encode().split("")', r, scope());
    fails('btoa($credentials["c"].password).length', r, scope());
    fails('btoa($credentials["c"].password).base64Decode()', r, scope());
    fails('atob($credentials["c"].password)', r, scope());
    fails('btoa($credentials["c"].password, 1)', r, scope());
  });

  it("masks the encoded value in output and logs", async () => {
    const echo = defineNode({
      type: "test.logecho",
      label: "Echo",
      category: "core",
      icon: "CircleIcon",
      config: z.object({ auth: z.string() }),
      defaultConfig: { auth: "" },
      credentialTypes: ["test.basic"],
      ports: { in: ["in"], out: ["out"] },
      run: ({ config, log }) => {
        log?.([{ level: "log", message: `sent ${config.auth}` }]);
        return { port: "out", data: { header: config.auth } };
      },
    });
    const node = (id: string, type: string, config: Record<string, unknown> = {}) => ({
      id,
      type,
      name: id,
      position: { x: 0, y: 0 },
      config,
      credentialId: null,
      pinned: null,
      onError: "fail" as const,
    });
    const graph: Graph = {
      schema: 1,
      nodes: [node("t", "trigger.test"), node("e", "test.logecho", { auth: `{{ ${basic} }}` })],
      edges: [{ id: "t-e", from: "t", fromPort: "out", to: "e", toPort: "in" }],
    };
    const events: NodeEndEvent[] = [];
    const result = await executeGraph({
      graph,
      registry: createRegistry([trig, echo]),
      triggerInput: {},
      mode: "production",
      signal: new AbortController().signal,
      hooks: [{ afterNode: (event) => void events.push(event) }],
      credentials: async () => ({
        type: "test.basic",
        data: { user: "ann", password: "pa55word" },
      }),
      sleep: async () => {},
    });
    assert.equal(result.status, "succeeded");
    const event = events.find((x) => x.node.id === "e");
    const text = JSON.stringify([event?.output, event?.logs]);
    assert.ok(!text.includes(btoa("ann:pa55word")), text);
    assert.ok(!text.includes("pa55word"), text);
    assert.ok(text.includes("***"), text);
  });
});

describe("round 3", () => {
  const dag = (n: number) =>
    `(() => { let b = [1]; for (let i = 0; i < ${n}; i++) b = [b, b]; return b; })()`;

  it("keeps a credential value out of every walk of data", () => {
    const c = {
      $credentials: new StrictRecord("Credential", {
        c: new StrictRecord('Field of credential "c"', { token: "sk_secret_value" }),
      }),
    };
    const t = '$credentials["c"].token';
    assert.equal(ev(`(() => { const x = ${t}; return 1; })()`, c), 1);
    assert.equal(ev(`"a" + ${t}`, c), "ask_secret_value");
    fails(`JSON.stringify(Object.keys(${t}))`, /credential/, c);
    fails(`Object.values({ a: ${t} })`, /credential/, c);
  });

  it("stops a value with shared parts that is huge when walked", () => {
    const started = Date.now();
    fails(`${dag(25)}`, /too big|took too long/);
    fails(
      `JSON.stringify((() => { let b = [1]; for (let i = 0; i < 25; i++) b = [b, b]; return b; })())`,
      /too big|took too long/,
    );
    fails(
      "`${(() => { let b = [1]; for (let i = 0; i < 25; i++) b = [b, b]; return b; })()}`",
      /too big|took too long/,
    );
    fails(
      "$jmespath((() => { let b = [1]; for (let i = 0; i < 25; i++) b = [b, b]; return b; })(), '[0]')",
      /too big|took too long/,
    );
    assert.ok(Array.isArray(ev(`${dag(10)}`)));
    assert.ok(Date.now() - started < 5000);
  });

  it("has a budget for many evaluations", () => {
    const budget = new ExpressionBudget({ deadlineMs: 150 });
    const started = Date.now();
    assert.throws(() => {
      for (let i = 0; i < 1000; i++) {
        ev(
          "(() => { let n = 0; for (let k = 0; k < 20000; k++) n += k; return n; })()",
          {},
          { budget },
        );
      }
    }, /took too long/);
    assert.ok(Date.now() - started < 3000);
    fails("'x'.repeat(2e6).hash()", /1 MB/);
    const scope = { [BUDGET]: new ExpressionBudget({ maxSteps: 50 }) };
    assert.throws(
      () => ev("Array(100).fill(1).map(x => x * 2).map(x => x + 1)", scope),
      /took too long/,
    );
    assert.throws(
      () =>
        resolveTemplate("{{ Array(100).fill(1).map(x => x * 2).map(x => x + 1) }}", { ...scope }),
      /took too long/,
    );
  });

  it("uses a global as a callback", () => {
    assert.deepEqual(ev("[1, 2, 3].map(String)"), ["1", "2", "3"]);
    assert.deepEqual(ev("['1', '2'].map(Number)"), [1, 2]);
    assert.deepEqual(ev("[0, 1, ''].filter(Boolean)"), [1]);
    assert.deepEqual(ev("['1.5', '2'].map(parseFloat)"), [1.5, 2]);
    assert.deepEqual(ev("['a b'].map(encodeURIComponent)"), ["a%20b"]);
    assert.deepEqual(ev("[1.4].map(Math.round)"), [1]);
  });

  it("goes deep with flat(Infinity) and big spreads", () => {
    assert.deepEqual(ev("[1, [2, [3, [4]]]].flat(Infinity)"), [1, 2, 3, 4]);
    assert.equal(ev("[...Array(300000).keys()].length"), 300000);
    assert.equal(ev("Math.max(...Array(50000).keys())"), 49999);
    assert.equal(ev("JSON.parse('[' + '1,'.repeat(300000) + '1]').length"), 300001);
  });

  it("does not charge twice for many matches", () => {
    const started = Date.now();
    assert.equal(ev("'a'.repeat(100000).replace(/a/g, 'b').length"), 100000);
    assert.ok(Date.now() - started < 3000);
  });

  it("takes a zone only as text or a number", () => {
    fails("DateTime.fromISO('2024-01-01', { zone: { a: 1 } })", /text or a number/);
    fails("$now.setZone({ a: 1 })", /text or a number/);
    assert.equal(ev("DateTime.utc(2024, 1, 1).setZone(60).hour"), 1);
  });

  it("follows JavaScript for sort and JSON.stringify", () => {
    assert.deepEqual(ev("[10, 9, 1].sort()"), [1, 10, 9]);
    assert.equal(ev("JSON.stringify(new Map([['a', 1]]))"), "{}");
    assert.equal(ev("JSON.stringify(new Set([1]))"), "{}");
    assert.equal(ev("JSON.stringify({ d: new Date(0) })"), '{"d":"1970-01-01T00:00:00.000Z"}');
    assert.deepEqual(ev("new Map([['a', 1]])"), { a: 1 });
  });
});
