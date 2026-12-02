// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { type CurlRequest, credentialFromAuth, parseCurl } from "./index";

function ok(text: string): CurlRequest {
  const result = parseCurl(text);
  if (!result.ok) throw new Error(`parse failed: ${result.error.code}`);
  return result.request;
}

function errorCode(text: string): string {
  const result = parseCurl(text);
  if (result.ok) throw new Error("expected an error");
  return result.error.code;
}

describe("parseCurl basics", () => {
  it("defaults to GET", () => {
    const r = ok("curl https://api.example.com/items");
    assert.equal(r.method, "GET");
    assert.equal(r.url, "https://api.example.com/items");
    assert.deepEqual(r.query, {});
    assert.deepEqual(r.headers, {});
    assert.equal(r.body, undefined);
    assert.equal(r.auth, null);
  });

  it("splits the query string", () => {
    const r = ok("curl 'https://api.example.com/s?q=hello%20world&page=2#top'");
    assert.equal(r.url, "https://api.example.com/s");
    assert.deepEqual(r.query, { q: "hello world", page: "2" });
  });

  it("reads --url and ignores harmless flags", () => {
    const r = ok("curl -sSLk -v -i --compressed --location --insecure --url https://a.test/x");
    assert.equal(r.url, "https://a.test/x");
    assert.equal(r.method, "GET");
  });

  it("skips values of flags that are not used", () => {
    const r = ok("curl -o out.json --max-time 5 --retry 3 https://a.test/x");
    assert.equal(r.url, "https://a.test/x");
  });

  it("joins line continuations", () => {
    const r = ok("curl https://a.test/x \\\n  -H 'X-One: 1' \\\n  -X DELETE");
    assert.equal(r.method, "DELETE");
    assert.deepEqual(r.headers, { "X-One": "1" });
  });

  it("joins Windows cmd continuations", () => {
    const r = ok('curl ^"https://a.test/x^" ^\r\n  -H ^"X-One: 1^" ^\r\n  -X PUT');
    assert.equal(r.url, "https://a.test/x");
    assert.equal(r.method, "PUT");
    assert.deepEqual(r.headers, { "X-One": "1" });
  });

  it("handles single and double quotes", () => {
    const r = ok(`curl "https://a.test/x" -H "X-A: it's" -H 'X-B: say "hi"'`);
    assert.deepEqual(r.headers, { "X-A": "it's", "X-B": 'say "hi"' });
  });

  it("handles joined short flags", () => {
    const r = ok("curl -XPATCH -H'X-A: 1' https://a.test/x");
    assert.equal(r.method, "PATCH");
    assert.deepEqual(r.headers, { "X-A": "1" });
  });

  it("handles --flag=value", () => {
    const r = ok("curl --request=PUT --header='X-A: 1' https://a.test/x");
    assert.equal(r.method, "PUT");
    assert.deepEqual(r.headers, { "X-A": "1" });
  });

  it("adds http when the scheme is missing", () => {
    assert.equal(ok("curl localhost:3000/ping").url, "http://localhost:3000/ping");
  });

  it("stops at a pipe", () => {
    const r = ok("curl -s https://a.test/x | jq .");
    assert.equal(r.url, "https://a.test/x");
  });

  it("reads $'...' quoting", () => {
    const r = ok('curl https://a.test/x -d $\'{"a":"line\\\\nbreak"}\'');
    assert.deepEqual(r.body, { a: "line\nbreak" });
  });

  it("maps user agent, referer and cookie to headers", () => {
    const r = ok("curl -A 'bot/1' -e https://r.test -b 'a=1; b=2' https://a.test/x");
    assert.deepEqual(r.headers, {
      "User-Agent": "bot/1",
      Referer: "https://r.test",
      Cookie: "a=1; b=2",
    });
  });
});

describe("parseCurl method and body", () => {
  it("uses POST when data is present", () => {
    const r = ok("curl https://a.test/x -d 'a=1'");
    assert.equal(r.method, "POST");
    assert.equal(r.body, "a=1");
    assert.equal(r.headers["Content-Type"], "application/x-www-form-urlencoded");
  });

  it("lets -X win over data", () => {
    assert.equal(ok("curl -X PUT -d a=1 https://a.test/x").method, "PUT");
  });

  it("joins several -d with &", () => {
    const r = ok("curl -d a=1 --data b=2 --data-raw c=3 https://a.test/x");
    assert.equal(r.body, "a=1&b=2&c=3");
  });

  it("encodes --data-urlencode", () => {
    const r = ok("curl --data-urlencode 'q=a b&c' --data-urlencode 'x y' https://a.test/x");
    assert.equal(r.body, "q=a%20b%26c&x%20y");
  });

  it("parses a JSON body when the content type is JSON", () => {
    const r = ok(
      `curl -H 'Content-Type: application/json' -d '{"a":1,"b":[true]}' https://a.test/x`,
    );
    assert.deepEqual(r.body, { a: 1, b: [true] });
  });

  it("parses a JSON body without a content type", () => {
    const r = ok(`curl -d '{"a":1}' https://a.test/x`);
    assert.deepEqual(r.body, { a: 1 });
    assert.equal(r.headers["Content-Type"], undefined);
  });

  it("keeps a string when the JSON is invalid", () => {
    const r = ok(`curl -H 'content-type: application/json' -d '{oops' https://a.test/x`);
    assert.equal(r.body, "{oops");
  });

  it("keeps a string for a non-JSON content type", () => {
    const r = ok(`curl -H 'Content-Type: text/plain' -d '{"a":1}' https://a.test/x`);
    assert.equal(r.body, '{"a":1}');
  });

  it("handles --json", () => {
    const r = ok(`curl --json '{"a":1}' https://a.test/x`);
    assert.equal(r.method, "POST");
    assert.deepEqual(r.body, { a: 1 });
    assert.equal(r.headers["Content-Type"], "application/json");
    assert.equal(r.headers.Accept, "application/json");
  });

  it("moves data to the query with -G", () => {
    const r = ok("curl -G -d 'a=1' --data-urlencode 'b=x y' https://a.test/x?c=3");
    assert.equal(r.method, "GET");
    assert.equal(r.body, undefined);
    assert.deepEqual(r.query, { c: "3", a: "1", b: "x y" });
  });

  it("maps -F to body fields", () => {
    const r = ok("curl -F name=Ada -F 'file=@a.png;type=image/png' https://a.test/x");
    assert.equal(r.method, "POST");
    assert.deepEqual(r.body, { name: "Ada", file: "@a.png" });
    assert.deepEqual(r.warnings, ["form_as_json"]);
  });

  it("returns an error for unsupported methods", () => {
    assert.equal(errorCode("curl -X CONNECT https://a.test/x"), "bad_method");
    assert.equal(errorCode("curl -X TRACE https://a.test/x"), "bad_method");
  });
});

describe("parseCurl errors", () => {
  it("reports empty text", () => assert.equal(errorCode("  \n"), "empty"));
  it("reports a command that is not curl", () =>
    assert.equal(errorCode("wget https://a.test"), "not_curl"));
  it("reports a missing URL", () => assert.equal(errorCode("curl -X POST"), "no_url"));
  it("reports an open quote", () =>
    assert.equal(errorCode("curl 'https://a.test"), "unclosed_quote"));
  it("reports a bad URL", () => assert.equal(errorCode("curl ftp://a.test/x"), "bad_url"));
});

describe("parseCurl auth", () => {
  it("detects a bearer token and removes the header", () => {
    const r = ok("curl -H 'authorization: bearer abc123' -H 'X-A: 1' https://a.test/x");
    assert.deepEqual(r.auth, { kind: "bearer", token: "abc123" });
    assert.deepEqual(r.headers, { "X-A": "1" });
  });

  it("detects -u", () => {
    const r = ok("curl -u ada:s3cret:x https://a.test/x");
    assert.deepEqual(r.auth, { kind: "basic", user: "ada", password: "s3cret:x" });
  });

  it("detects -u with a key only", () => {
    const r = ok("curl -u sk_test_123: https://a.test/x");
    assert.deepEqual(r.auth, { kind: "basic", user: "sk_test_123", password: "" });
  });

  it("detects a Basic header", () => {
    const encoded = Buffer.from("ada:pw").toString("base64");
    const r = ok(`curl -H 'Authorization: Basic ${encoded}' https://a.test/x`);
    assert.deepEqual(r.auth, { kind: "basic", user: "ada", password: "pw" });
    assert.deepEqual(r.headers, {});
  });

  it("detects a login in the URL", () => {
    const r = ok("curl https://ada:pw@a.test/x");
    assert.deepEqual(r.auth, { kind: "basic", user: "ada", password: "pw" });
    assert.equal(r.url, "https://a.test/x");
  });

  it("detects API key headers", () => {
    for (const name of ["x-api-key", "X-API-Key", "api-key", "apikey", "X-Auth-Token"]) {
      const r = ok(`curl -H '${name}: k1' -H 'Accept: text/plain' https://a.test/x`);
      assert.deepEqual(r.auth, { kind: "header", name, value: "k1" }, name);
      assert.deepEqual(r.headers, { Accept: "text/plain" }, name);
    }
  });

  it("puts other Authorization schemes in a header credential", () => {
    const r = ok("curl -H 'Authorization: token ghp_abc' https://a.test/x");
    assert.deepEqual(r.auth, { kind: "header", name: "Authorization", value: "token ghp_abc" });
    assert.deepEqual(r.headers, {});
  });

  it("maps auth to a credential type", () => {
    assert.deepEqual(credentialFromAuth({ kind: "bearer", token: "t" }), {
      type: "http.bearer",
      fields: { token: "t" },
    });
    assert.deepEqual(credentialFromAuth({ kind: "basic", user: "u", password: "p" }), {
      type: "http.basic",
      fields: { username: "u", password: "p" },
    });
    assert.deepEqual(credentialFromAuth({ kind: "header", name: "X-Key", value: "v" }), {
      type: "http.header",
      fields: { name: "X-Key", value: "v" },
    });
  });
});

describe("parseCurl real-world samples", () => {
  it("Stripe", () => {
    const r = ok(`curl https://api.stripe.com/v1/charges \\
  -u sk_test_example: \\
  -d amount=2000 \\
  -d currency=usd \\
  -d source=tok_visa \\
  -d "description=My First Test Charge"`);
    assert.equal(r.method, "POST");
    assert.equal(r.url, "https://api.stripe.com/v1/charges");
    assert.equal(
      r.body,
      "amount=2000&currency=usd&source=tok_visa&description=My First Test Charge",
    );
    assert.deepEqual(r.auth, {
      kind: "basic",
      user: "sk_test_example",
      password: "",
    });
  });

  it("OpenAI", () => {
    const r = ok(`curl https://api.openai.com/v1/chat/completions \\
  -H "Content-Type: application/json" \\
  -H "Authorization: Bearer sk-example" \\
  -d '{
    "model": "gpt-4o",
    "messages": [{"role": "user", "content": "Hello!"}]
  }'`);
    assert.equal(r.method, "POST");
    assert.deepEqual(r.auth, { kind: "bearer", token: "sk-example" });
    assert.deepEqual(r.headers, { "Content-Type": "application/json" });
    assert.deepEqual(r.body, { model: "gpt-4o", messages: [{ role: "user", content: "Hello!" }] });
  });

  it("GitHub", () => {
    const r = ok(`curl -L \\
  -X POST \\
  -H "Accept: application/vnd.github+json" \\
  -H "Authorization: Bearer ghp_example" \\
  -H "X-GitHub-Api-Version: 2022-11-28" \\
  https://api.github.com/repos/OWNER/REPO/issues \\
  -d '{"title":"Found a bug","labels":["bug"]}'`);
    assert.equal(r.url, "https://api.github.com/repos/OWNER/REPO/issues");
    assert.deepEqual(r.auth, { kind: "bearer", token: "ghp_example" });
    assert.deepEqual(r.headers, {
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
    });
    assert.deepEqual(r.body, { title: "Found a bug", labels: ["bug"] });
  });

  it("Slack", () => {
    const r = ok(`curl -X POST -H 'Authorization: Bearer xoxb-your-token' \\
-H 'Content-type: application/json; charset=utf-8' \\
--data '{"channel":"C123456","text":"I hope the tour went well, Mr. Wonka."}' \\
https://slack.com/api/chat.postMessage`);
    assert.equal(r.method, "POST");
    assert.deepEqual(r.auth, { kind: "bearer", token: "xoxb-your-token" });
    assert.deepEqual(r.body, {
      channel: "C123456",
      text: "I hope the tour went well, Mr. Wonka.",
    });
  });

  it("Chrome cmd copy", () => {
    const r = ok(
      'curl ^"https://a.test/api^" ^\r\n  -H ^"content-type: application/json^" ^\r\n  --data-raw ^"^{^\\^"a^\\^":1^}^"',
    );
    assert.equal(r.method, "POST");
    assert.deepEqual(r.body, { a: 1 });
  });
});
