// SPDX-License-Identifier: AGPL-3.0-only

/** The methods of the HTTP Request node. */
export const CURL_METHODS = ["DELETE", "GET", "HEAD", "OPTIONS", "PATCH", "POST", "PUT"] as const;
export type CurlMethod = (typeof CURL_METHODS)[number];

/** A secret that the parser took out of the headers. The caller makes a credential from it. */
export type CurlAuth =
  | { kind: "bearer"; token: string }
  | { kind: "basic"; user: string; password: string }
  | { kind: "header"; name: string; value: string };

export type CurlWarning = "form_as_json";

export type CurlRequest = {
  method: CurlMethod;
  /** The URL without query string, fragment, and login. */
  url: string;
  query: Record<string, string>;
  /** The headers without the secret that `auth` holds. */
  headers: Record<string, string>;
  /** An object or array for JSON, a string for other data. Undefined when the command sends none. */
  body: unknown;
  auth: CurlAuth | null;
  warnings: CurlWarning[];
};

export type CurlErrorCode =
  | "empty"
  | "not_curl"
  | "unclosed_quote"
  | "no_url"
  | "bad_url"
  | "bad_method";

export type CurlResult =
  | { ok: true; request: CurlRequest }
  | { ok: false; error: { code: CurlErrorCode; detail?: string } };

const fail = (code: CurlErrorCode, detail?: string): CurlResult => ({
  ok: false,
  error: { code, detail },
});

/** Names of headers that carry an API key. Lower case. */
const SECRET_HEADERS = new Set([
  "x-api-key",
  "api-key",
  "apikey",
  "x-auth-token",
  "x-api-token",
  "x-access-token",
]);

/** Short flags that take a value. */
const SHORT_WITH_VALUE = new Set("XHduFAbeomxwETKcDzrYyCt".split(""));

/** Long flags that take a value. */
const LONG_WITH_VALUE = new Set([
  "request",
  "header",
  "data",
  "data-raw",
  "data-binary",
  "data-ascii",
  "data-urlencode",
  "user",
  "form",
  "form-string",
  "url",
  "json",
  "user-agent",
  "cookie",
  "referer",
  "output",
  "max-time",
  "connect-timeout",
  "retry",
  "retry-delay",
  "retry-max-time",
  "proxy",
  "proxy-user",
  "cacert",
  "capath",
  "cert",
  "key",
  "write-out",
  "upload-file",
  "resolve",
  "oauth2-bearer",
  "cookie-jar",
  "dump-header",
  "limit-rate",
  "max-redirs",
  "interface",
  "config",
  "range",
  "time-cond",
  "connect-to",
  "speed-limit",
  "speed-time",
]);

const ANSI_ESCAPES: Record<string, string> = {
  n: "\n",
  t: "\t",
  r: "\r",
  "\\": "\\",
  "'": "'",
  '"': '"',
  a: "\x07",
  b: "\b",
  f: "\f",
  v: "\v",
  e: "\x1b",
};

/** Chrome writes a Windows command with `^` as the escape character. */
function unescapeCmd(text: string): string {
  if (!/\^\r?\n/.test(text)) return text;
  return text.replace(/\^\r?\n/g, "").replace(/\^([\s\S])/g, "$1");
}

type Tokens = { tokens: string[] } | { unclosed: true };

/** Splits a command like a POSIX shell. It stops at `|`, `;`, `&&` and `>` outside quotes. */
export function tokenize(input: string): Tokens {
  const text = unescapeCmd(input.replace(/\r\n/g, "\n"));
  const tokens: string[] = [];
  let word = "";
  let inWord = false;
  const push = () => {
    if (inWord) tokens.push(word);
    word = "";
    inWord = false;
  };
  let i = 0;
  while (i < text.length) {
    const c = text[i] as string;
    if (c === "\\" && text[i + 1] === "\n") {
      i += 2;
      continue;
    }
    if (c === "\\") {
      if (i + 1 < text.length) {
        word += text[i + 1];
        inWord = true;
      }
      i += 2;
      continue;
    }
    if (c === "'") {
      const end = text.indexOf("'", i + 1);
      if (end === -1) return { unclosed: true };
      word += text.slice(i + 1, end);
      inWord = true;
      i = end + 1;
      continue;
    }
    if (c === "$" && text[i + 1] === "'") {
      // ANSI-C quoting. Browsers use it for bodies with special characters.
      i += 2;
      let closed = false;
      while (i < text.length) {
        const d = text[i] as string;
        if (d === "'") {
          closed = true;
          i++;
          break;
        }
        if (d === "\\" && i + 1 < text.length) {
          const e = text[i + 1] as string;
          const hex = /^(?:u([0-9a-fA-F]{1,4})|x([0-9a-fA-F]{1,2}))/.exec(text.slice(i + 1, i + 6));
          if (hex) {
            word += String.fromCodePoint(Number.parseInt(hex[1] ?? hex[2] ?? "0", 16));
            i += 1 + hex[0].length;
            continue;
          }
          word += ANSI_ESCAPES[e] ?? `\\${e}`;
          i += 2;
          continue;
        }
        word += d;
        i++;
      }
      if (!closed) return { unclosed: true };
      inWord = true;
      continue;
    }
    if (c === '"') {
      i++;
      let closed = false;
      while (i < text.length) {
        const d = text[i] as string;
        if (d === '"') {
          closed = true;
          i++;
          break;
        }
        const next = text[i + 1];
        if (d === "\\" && next !== undefined && '"\\$`\n'.includes(next)) {
          if (next !== "\n") word += next;
          i += 2;
          continue;
        }
        word += d;
        i++;
      }
      if (!closed) return { unclosed: true };
      inWord = true;
      continue;
    }
    if (c === " " || c === "\t" || c === "\n") {
      push();
      i++;
      continue;
    }
    if (c === "|" || c === ";" || c === ">" || c === "<" || (c === "&" && text[i + 1] === "&")) {
      // The command ends. A file descriptor like the 2 of `2>&1` goes away.
      if (/^\d+$/.test(word)) {
        word = "";
        inWord = false;
      }
      push();
      return { tokens };
    }
    word += c;
    inWord = true;
    i++;
  }
  push();
  return { tokens };
}

function decodeForm(value: string): string {
  try {
    return decodeURIComponent(value.replace(/\+/g, " "));
  } catch {
    return value;
  }
}

function parseDataPairs(data: string): [string, string][] {
  return data
    .split("&")
    .filter((part) => part !== "")
    .map((part): [string, string] => {
      const eq = part.indexOf("=");
      return eq === -1
        ? [decodeForm(part), ""]
        : [decodeForm(part.slice(0, eq)), decodeForm(part.slice(eq + 1))];
    });
}

/** `--data-urlencode`: `name=content`, `=content`, or `content`. */
function urlencodeData(value: string): string {
  const eq = value.indexOf("=");
  if (eq === -1) return encodeURIComponent(value);
  const name = value.slice(0, eq);
  const content = encodeURIComponent(value.slice(eq + 1));
  return name === "" ? content : `${name}=${content}`;
}

function findHeaderKey(headers: Record<string, string>, name: string): string | undefined {
  const lower = name.toLowerCase();
  return Object.keys(headers).find((key) => key.toLowerCase() === lower);
}

function setHeader(headers: Record<string, string>, name: string, value: string): void {
  const existing = findHeaderKey(headers, name);
  if (existing !== undefined) delete headers[existing];
  headers[name] = value;
}

function getHeader(headers: Record<string, string>, name: string): string | undefined {
  const key = findHeaderKey(headers, name);
  return key === undefined ? undefined : headers[key];
}

function decodeBasic(encoded: string): { user: string; password: string } | null {
  const text = Buffer.from(encoded, "base64").toString("utf8");
  const colon = text.indexOf(":");
  if (colon === -1 || text.includes("\ufffd")) return null;
  return { user: text.slice(0, colon), password: text.slice(colon + 1) };
}

type Login = { user: string; password: string };

/** Takes the first secret out of the headers. A `-u` login or a URL login comes first. */
function detectAuth(
  headers: Record<string, string>,
  login: Login | null,
  bearer: string | null,
): CurlAuth | null {
  if (login) return { kind: "basic", user: login.user, password: login.password };
  if (bearer) return { kind: "bearer", token: bearer };
  const authKey = findHeaderKey(headers, "authorization");
  if (authKey !== undefined) {
    const value = (headers[authKey] ?? "").trim();
    const match = /^(\S+)\s+(.+)$/.exec(value);
    const scheme = match?.[1]?.toLowerCase();
    const rest = match?.[2]?.trim() ?? "";
    if (scheme === "bearer") {
      delete headers[authKey];
      return { kind: "bearer", token: rest };
    }
    if (scheme === "basic") {
      const decoded = decodeBasic(rest);
      if (decoded) {
        delete headers[authKey];
        return { kind: "basic", user: decoded.user, password: decoded.password };
      }
    }
    // Other schemes, like `token` or `Bot`, go in a header credential.
    delete headers[authKey];
    return { kind: "header", name: authKey, value };
  }
  for (const [name, value] of Object.entries(headers)) {
    if (SECRET_HEADERS.has(name.toLowerCase())) {
      delete headers[name];
      return { kind: "header", name, value };
    }
  }
  return null;
}

function isMethod(value: string): value is CurlMethod {
  return (CURL_METHODS as readonly string[]).includes(value);
}

/** Turns a cURL command into the config of an HTTP Request node. */
export function parseCurl(text: string): CurlResult {
  if (text.trim() === "") return fail("empty");
  const split = tokenize(text.trim().replace(/^\$\s+/, ""));
  if ("unclosed" in split) return fail("unclosed_quote");
  const tokens = split.tokens;
  if (tokens[0] !== "curl") return fail("not_curl");

  // The closure below sets these. A `let` would narrow to its first value.
  const state: { method?: string; login: Login | null; bearer: string | null } = {
    login: null,
    bearer: null,
  };
  let url: string | undefined;
  const headers: Record<string, string> = {};
  const data: string[] = [];
  const forms: [string, string][] = [];
  let jsonData = false;
  let getMode = false;

  const apply = (flag: string, value: string | undefined) => {
    const v = value ?? "";
    switch (flag) {
      case "X":
      case "request":
        state.method = v;
        break;
      case "H":
      case "header": {
        const colon = v.indexOf(":");
        if (colon <= 0) break;
        const name = v.slice(0, colon).trim();
        const headerValue = v.slice(colon + 1).trim();
        if (name !== "" && headerValue !== "") setHeader(headers, name, headerValue);
        break;
      }
      case "d":
      case "data":
      case "data-raw":
      case "data-binary":
      case "data-ascii":
        data.push(v);
        break;
      case "data-urlencode":
        data.push(urlencodeData(v));
        break;
      case "json":
        data.push(v);
        jsonData = true;
        break;
      case "u":
      case "user": {
        const colon = v.indexOf(":");
        state.login =
          colon === -1
            ? { user: v, password: "" }
            : { user: v.slice(0, colon), password: v.slice(colon + 1) };
        break;
      }
      case "F":
      case "form":
      case "form-string": {
        // `name=value;type=text/plain` keeps only the value.
        const eq = v.indexOf("=");
        if (eq > 0) {
          const raw = v.slice(eq + 1);
          const plain = raw.startsWith('"') ? raw : raw.replace(/;(type|filename|headers)=.*$/, "");
          forms.push([v.slice(0, eq), plain.replace(/^"(.*)"$/, "$1")]);
        }
        break;
      }
      case "url":
        url ??= v;
        break;
      case "A":
      case "user-agent":
        setHeader(headers, "User-Agent", v);
        break;
      case "e":
      case "referer":
        setHeader(headers, "Referer", v);
        break;
      case "b":
      case "cookie":
        if (v.includes("=")) setHeader(headers, "Cookie", v);
        break;
      case "oauth2-bearer":
        state.bearer = v;
        break;
      case "G":
      case "get":
        getMode = true;
        break;
      default:
        break;
    }
  };

  for (let i = 1; i < tokens.length; i++) {
    const token = tokens[i] as string;
    if (token.startsWith("--") && token.length > 2) {
      const eq = token.indexOf("=");
      const name = token.slice(2, eq === -1 ? undefined : eq);
      if (!LONG_WITH_VALUE.has(name)) apply(name, undefined);
      else if (eq !== -1) apply(name, token.slice(eq + 1));
      else {
        apply(name, tokens[i + 1]);
        i++;
      }
      continue;
    }
    if (token.startsWith("-") && token.length > 1) {
      // Short flags can join: `-sSL`, `-XPOST`, `-H'a: b'`.
      for (let j = 1; j < token.length; j++) {
        const flag = token[j] as string;
        if (!SHORT_WITH_VALUE.has(flag)) {
          apply(flag, undefined);
          continue;
        }
        const rest = token.slice(j + 1);
        if (rest !== "") apply(flag, rest);
        else {
          apply(flag, tokens[i + 1]);
          i++;
        }
        break;
      }
      continue;
    }
    url ??= token;
  }

  if (url === undefined || url === "") return fail("no_url");
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(url) ? url : `http://${url}`;
  let parsed: URL;
  try {
    parsed = new URL(withScheme);
  } catch {
    return fail("bad_url", url);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return fail("bad_url", url);

  const query: Record<string, string> = {};
  for (const [name, value] of parsed.searchParams) query[name] = value;
  if (state.login === null && parsed.username !== "") {
    state.login = {
      user: decodeForm(parsed.username),
      password: decodeForm(parsed.password),
    };
  }
  const cleanUrl = `${parsed.origin}${parsed.pathname}`;

  const warnings: CurlWarning[] = [];
  let body: unknown;
  let hasData = false;
  if (getMode && data.length > 0) {
    for (const [name, value] of parseDataPairs(data.join("&"))) query[name] = value;
  } else if (data.length > 0) {
    hasData = true;
    const joined = data.join(jsonData ? "" : "&");
    if (jsonData) {
      if (getHeader(headers, "Content-Type") === undefined) {
        headers["Content-Type"] = "application/json";
      }
      if (getHeader(headers, "Accept") === undefined) headers.Accept = "application/json";
    }
    const type = getHeader(headers, "Content-Type");
    let json: unknown;
    let isJson = false;
    if (type === undefined || /json/i.test(type)) {
      try {
        json = JSON.parse(joined);
        // Without a content type, only an object or an array counts as JSON.
        isJson = type !== undefined || (typeof json === "object" && json !== null);
      } catch {
        isJson = false;
      }
    }
    body = isJson ? json : joined;
    if (!isJson && type === undefined) {
      headers["Content-Type"] = "application/x-www-form-urlencoded";
    }
  } else if (forms.length > 0) {
    hasData = true;
    body = Object.fromEntries(forms);
    warnings.push("form_as_json");
  }

  const methodText = state.method?.toUpperCase();
  let method: CurlMethod;
  if (methodText !== undefined) {
    if (!isMethod(methodText)) return fail("bad_method", methodText);
    method = methodText;
  } else method = hasData ? "POST" : "GET";

  const auth = detectAuth(headers, state.login, state.bearer);
  return { ok: true, request: { method, url: cleanUrl, query, headers, body, auth, warnings } };
}

/** The credential type and the field values for an auth that the parser found. */
export function credentialFromAuth(auth: CurlAuth): {
  type: string;
  fields: Record<string, string>;
} {
  switch (auth.kind) {
    case "bearer":
      return { type: "http.bearer", fields: { token: auth.token } };
    case "basic":
      return { type: "http.basic", fields: { username: auth.user, password: auth.password } };
    case "header":
      return { type: "http.header", fields: { name: auth.name, value: auth.value } };
  }
}
