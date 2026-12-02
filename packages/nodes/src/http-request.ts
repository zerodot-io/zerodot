// SPDX-License-Identifier: AGPL-3.0-only
import { defineNode, resolveTemplate } from "@zerodot/engine";
import type { Agent, ProxyAgent } from "undici";
import { z } from "zod";
import { toBinary } from "./binary";
import { credentialHeader } from "./credential-header";

/** A field with `option: true` shows under "Options" in the editor, after the user adds it. */
const option = (title: string) => ({ option: true, title });

export default defineNode({
  type: "http.request",
  usableAsTool: true,
  label: "HTTP Request",
  description: "Call any HTTP API and get the response",
  category: "core",
  icon: "Globe02Icon",
  config: z.object({
    // ── Core parameters ──────────────────────────────────────────────────
    method: z.enum(["DELETE", "GET", "HEAD", "OPTIONS", "PATCH", "POST", "PUT"]).meta({
      title: "Method",
      hints: {
        GET: "Read data",
        POST: "Send data or create something",
        PUT: "Replace something",
        PATCH: "Change part of something",
        DELETE: "Remove something",
        HEAD: "Get the headers only",
        OPTIONS: "Check supported methods",
      },
    }),
    url: z.url(),

    // ── Query parameters ─────────────────────────────────────────────────
    sendQuery: z.boolean().default(false).meta({ title: "Send Query Parameters" }),
    specifyQuery: z
      .enum(["fields", "json"])
      .default("fields")
      .meta({
        title: "Specify Query Parameters",
        labels: { fields: "Using Fields Below", json: "Using JSON" },
        showWhen: { sendQuery: [true] },
      }),
    query: z
      .record(z.string(), z.coerce.string())
      .optional()
      .meta({
        title: "Query Parameters",
        showWhen: { sendQuery: [true], specifyQuery: ["fields"] },
      }),
    jsonQuery: z
      .string()
      .optional()
      .meta({
        title: "JSON Query Parameters",
        showWhen: { sendQuery: [true], specifyQuery: ["json"] },
      }),

    // ── Headers ──────────────────────────────────────────────────────────
    sendHeaders: z.boolean().default(false).meta({ title: "Send Headers" }),
    specifyHeaders: z
      .enum(["fields", "json"])
      .default("fields")
      .meta({
        title: "Specify Headers",
        labels: { fields: "Using Fields Below", json: "Using JSON" },
        showWhen: { sendHeaders: [true] },
      }),
    headers: z
      .record(z.string(), z.coerce.string())
      .optional()
      .meta({ showWhen: { sendHeaders: [true], specifyHeaders: ["fields"] } }),
    jsonHeaders: z
      .string()
      .optional()
      .meta({
        title: "JSON Headers",
        showWhen: { sendHeaders: [true], specifyHeaders: ["json"] },
      }),

    // ── Body ─────────────────────────────────────────────────────────────
    sendBody: z.boolean().default(false).meta({ title: "Send Body" }),
    contentType: z
      .enum(["json", "form-urlencoded", "multipart-form-data", "binaryData", "raw"])
      .default("json")
      .meta({
        title: "Body Content Type",
        labels: {
          json: "JSON",
          "form-urlencoded": "Form URL Encoded",
          "multipart-form-data": "Form-Data",
          binaryData: "Binary File",
          raw: "Raw",
        },
        showWhen: { sendBody: [true] },
      }),
    // JSON body
    specifyBody: z
      .enum(["fields", "json"])
      .default("fields")
      .meta({
        title: "Specify Body",
        labels: { fields: "Using Fields Below", json: "Using JSON" },
        showWhen: { sendBody: [true], contentType: ["json"] },
      }),
    body: z
      .unknown()
      .optional()
      .meta({
        ui: "fields",
        showWhen: { sendBody: [true], contentType: ["json"], specifyBody: ["fields"] },
      }),
    jsonBody: z
      .string()
      .optional()
      .meta({
        title: "JSON Body",
        showWhen: { sendBody: [true], contentType: ["json"], specifyBody: ["json"] },
      }),
    // Form URLencoded body
    specifyFormBody: z
      .enum(["fields", "single"])
      .default("fields")
      .meta({
        title: "Specify Body",
        labels: { fields: "Using Fields Below", single: "Using Single Field" },
        showWhen: { sendBody: [true], contentType: ["form-urlencoded"] },
      }),
    formBody: z
      .record(z.string(), z.coerce.string())
      .optional()
      .meta({
        showWhen: {
          sendBody: [true],
          contentType: ["form-urlencoded"],
          specifyFormBody: ["fields"],
        },
      }),
    singleFormBody: z
      .string()
      .optional()
      .meta({
        title: "Body",
        showWhen: {
          sendBody: [true],
          contentType: ["form-urlencoded"],
          specifyFormBody: ["single"],
        },
      }),
    // Multipart form-data body
    multipartBody: z
      .array(
        z.object({
          name: z.string(),
          value: z.string(),
        }),
      )
      .optional()
      .meta({
        showWhen: { sendBody: [true], contentType: ["multipart-form-data"] },
      }),
    // Binary file body
    inputDataFieldName: z
      .string()
      .optional()
      .meta({
        title: "Input Data Field Name",
        showWhen: { sendBody: [true], contentType: ["binaryData"] },
      }),
    // Raw body
    rawContentType: z
      .string()
      .optional()
      .meta({
        title: "Content Type",
        showWhen: { sendBody: [true], contentType: ["raw"] },
      }),
    rawBody: z
      .string()
      .optional()
      .meta({
        title: "Body",
        showWhen: { sendBody: [true], contentType: ["raw"] },
      }),

    // ── Options ──────────────────────────────────────────────────────────

    // Array format in query parameters
    arrayFormat: z
      .enum(["noBrackets", "brackets", "indices"])
      .optional()
      .meta({
        ...option("Array Format in Query Parameters"),
        labels: {
          noBrackets: "No Brackets",
          brackets: "Brackets Only",
          indices: "Brackets with Indices",
        },
        description:
          "How arrays in query parameters are formatted: foo=bar&foo=qux, foo[]=bar, or foo[0]=bar.",
        showWhen: { sendQuery: [true] },
      }),

    // Batching
    batchSize: z
      .number()
      .int()
      .optional()
      .meta({
        ...option("Items per Batch"),
        description: "Input is split into batches to throttle requests. -1 for disabled.",
      }),
    batchInterval: z
      .number()
      .int()
      .min(0)
      .optional()
      .meta({
        ...option("Batch Interval (ms)"),
        description: "Time in milliseconds between each batch of requests. 0 for disabled.",
      }),

    // SSL
    ignoreSSL: z
      .boolean()
      .optional()
      .meta({
        ...option("Ignore SSL Issues"),
        description: "Download the response even if SSL certificate validation fails.",
      }),

    // Header case
    lowercaseHeaders: z
      .boolean()
      .optional()
      .meta({
        ...option("Lowercase Headers"),
        description: "Lowercase header names. Turned on by default.",
      }),

    // Redirects
    followRedirects: z
      .boolean()
      .optional()
      .meta({
        ...option("Follow Redirects"),
        description: "Follow all redirects.",
      }),
    maxRedirects: z
      .number()
      .int()
      .min(1)
      .optional()
      .meta({
        ...option("Max Redirects"),
        showWhen: { followRedirects: [true] },
      }),

    // Response
    fullResponse: z.boolean().default(false).meta({
      description: "Return status, headers, and body. Error statuses do not fail the node.",
    }),
    neverError: z
      .boolean()
      .optional()
      .meta({
        ...option("Never Error"),
        description: "Succeed regardless of the status code returned.",
      }),
    responseFormat: z
      .enum(["autodetect", "file", "json", "text"])
      .optional()
      .meta({
        ...option("Response Format"),
        labels: {
          autodetect: "Autodetect",
          file: "File",
          json: "JSON",
          text: "Text",
        },
      }),
    outputPropertyName: z
      .string()
      .optional()
      .meta({
        ...option("Put Output in Field"),
        showWhen: { responseFormat: ["file", "text"] },
      }),

    // Pagination
    paginationMode: z
      .enum(["off", "updateAParameterInEachRequest", "responseContainsNextURL"])
      .optional()
      .meta({
        ...option("Pagination Mode"),
        labels: {
          off: "Off",
          updateAParameterInEachRequest: "Update a Parameter in Each Request",
          responseContainsNextURL: "Response Contains Next URL",
        },
      }),
    nextURL: z
      .string()
      .optional()
      .meta({
        ...option("Next URL"),
        description:
          "Expression for the URL of the next page. Use $response.body, $response.headers, $pageCount.",
        showWhen: { paginationMode: ["responseContainsNextURL"] },
      }),
    paginationParameters: z
      .array(
        z.object({
          type: z.enum(["body", "headers", "qs"]).default("qs"),
          name: z.string(),
          value: z.string(),
        }),
      )
      .optional()
      .meta({
        ...option("Pagination Parameters"),
        description: "Parameters to update on each page. Use $pageCount and $response in values.",
        showWhen: { paginationMode: ["updateAParameterInEachRequest"] },
      }),
    paginationCompleteWhen: z
      .enum(["responseIsEmpty", "receiveSpecificStatusCodes", "other"])
      .optional()
      .meta({
        ...option("Pagination Complete When"),
        labels: {
          responseIsEmpty: "Response Is Empty",
          receiveSpecificStatusCodes: "Receive Specific Status Code(s)",
          other: "Other",
        },
        hideWhen: { paginationMode: ["off"] },
      }),
    statusCodesWhenComplete: z
      .string()
      .optional()
      .meta({
        ...option("Status Code(s) when Complete"),
        description: "Accepts comma-separated values.",
        showWhen: { paginationCompleteWhen: ["receiveSpecificStatusCodes"] },
      }),
    completeExpression: z
      .string()
      .optional()
      .meta({
        ...option("Complete Expression"),
        description: "Evaluates to true when pagination is complete.",
        showWhen: { paginationCompleteWhen: ["other"] },
      }),
    limitPagesFetched: z
      .boolean()
      .optional()
      .meta({
        ...option("Limit Pages Fetched"),
        hideWhen: { paginationMode: ["off"] },
      }),
    maxPages: z
      .number()
      .int()
      .min(1)
      .optional()
      .meta({
        ...option("Max Pages"),
        showWhen: { limitPagesFetched: [true] },
      }),
    paginationInterval: z
      .number()
      .int()
      .min(0)
      .optional()
      .meta({
        ...option("Interval Between Requests (ms)"),
        description: "Time in milliseconds to wait between paginated requests.",
        hideWhen: { paginationMode: ["off"] },
      }),

    // Proxy
    proxy: z
      .string()
      .optional()
      .meta({
        ...option("Proxy"),
        description: "HTTP proxy to use.",
      }),

    // Largest response body the node reads
    maxResponseMb: z
      .number()
      .min(0.001)
      .max(1024)
      .optional()
      .meta({
        ...option("Max Response Size (MB)"),
        description: "The node fails when the response body is larger. The default is 50 MB.",
      }),

    // Timeout
    timeoutMs: z.number().int().min(1).max(300_000).default(30_000),

    // Send credentials on cross-origin redirect
    sendCredentialsOnCrossOriginRedirect: z
      .boolean()
      .optional()
      .meta({
        ...option("Send Credentials on Cross-Origin Redirect"),
        description:
          'Send credentials, like the "Authorization" header, on redirects to a different origin.',
      }),
  }),
  defaultConfig: {
    method: "GET",
    url: "https://",
    sendQuery: false,
    sendHeaders: false,
    sendBody: false,
    timeoutMs: 30_000,
    fullResponse: false,
  },
  // Pagination expression fields must not be resolved by the engine — the run resolves them
  // with $pageCount and $response added to the scope.
  rawConfigKeys: ["nextURL", "completeExpression", "paginationParameters"],
  credentialTypes: ["http.basic", "http.bearer", "http.header", "oauth2.generic"],
  credentialOptional: true,
  ports: { in: ["in"], out: ["out"] },
  subtitle: (config) =>
    typeof config.url === "string" && config.url !== "https://"
      ? `${String(config.method ?? "GET")}: ${config.url}`
      : undefined,
  async run({ config, credential, signal, input }) {
    // Handle batching if input is an array and batching is configured
    const batchSize = typeof config.batchSize === "number" ? config.batchSize : 0;
    const batchInterval = typeof config.batchInterval === "number" ? config.batchInterval : 0;

    if (Array.isArray(input) && batchSize > 0) {
      const results: unknown[] = [];
      for (let i = 0; i < input.length; i += batchSize) {
        const batch = input.slice(i, i + batchSize);
        const batchResults = await Promise.all(
          batch.map((item) => executeOnce(config, credential, signal, item)),
        );
        results.push(...batchResults);

        // Wait between batches (except after the last batch)
        if (batchInterval > 0 && i + batchSize < input.length) {
          await new Promise<void>((resolve) => {
            const timer = setTimeout(resolve, batchInterval);
            signal.addEventListener("abort", () => clearTimeout(timer), { once: true });
          });
        }
      }
      return { port: "out", data: results };
    }

    const paginationMode = config.paginationMode as string | undefined;
    const isPaginating = paginationMode !== undefined && paginationMode !== "off";

    if (!isPaginating) {
      const result = await executeOnce(config, credential, signal, input);
      return { port: "out", data: result };
    }

    // Pagination loop
    const allPages: unknown[] = [];
    let pageCount = 0;
    let previousResponse: PaginationContext["response"] = null;
    let previousRequest: PaginationContext["request"] = null;
    const maxPages =
      config.limitPagesFetched === true
        ? Math.max(1, (config.maxPages as number) || 100)
        : Infinity;
    const interval = Math.max(0, (config.paginationInterval as number) || 0);
    // currentUrl tracks the URL across pages (for responseContainsNextURL mode)
    let currentUrl = String(config.url ?? "");

    while (pageCount < maxPages) {
      // Wait between pages (not on the first)
      if (pageCount > 0 && interval > 0) {
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, interval);
          signal.addEventListener("abort", () => clearTimeout(timer), { once: true });
        });
      }

      const paginationCtx: PaginationContext = {
        pageCount,
        response: previousResponse,
        request: previousRequest,
      };

      // Build a per-page config with pagination params merged in
      const pageConfig: Record<string, unknown> = { ...config, url: currentUrl };
      applyPaginationParams(pageConfig, paginationCtx);

      const result = await executeOnce(pageConfig, credential, signal, input);

      // Normalize to a full response shape for pagination context
      const fullResult =
        typeof result === "object" && result !== null && "status" in result
          ? (result as {
              status: number;
              ok: boolean;
              headers: Record<string, string>;
              body: unknown;
            })
          : { status: 200, ok: true, headers: {} as Record<string, string>, body: result };

      previousResponse = {
        body: fullResult.body,
        headers: fullResult.headers,
        statusCode: fullResult.status,
      };
      previousRequest = {
        url: currentUrl,
        method: String(pageConfig.method ?? "GET"),
        headers: {},
      };

      allPages.push(fullResult.body);

      // Check completion conditions
      if (isPaginationComplete(config, fullResult, paginationCtx)) break;

      // Determine next URL
      if (paginationMode === "responseContainsNextURL") {
        const resolved = resolvePaginationExpression(
          config.nextURL as string | undefined,
          paginationCtx,
        );
        if (!resolved || typeof resolved !== "string" || resolved.trim() === "") break;
        currentUrl = resolved;
      }

      pageCount++;
    }

    return { port: "out", data: allPages };
  },
});

// ─── Helpers ──────────────────────────────────────────────────────────────────

type ResolvedCredential = {
  type: string;
  data: Record<string, unknown>;
};

type PaginationContext = {
  pageCount: number;
  response: { body: unknown; headers: Record<string, string>; statusCode: number } | null;
  request: { url: string; method: string; headers: Record<string, string> } | null;
};

/**
 * Execute a single HTTP request (one page if paginating). Returns the parsed response body,
 * or the full response object when fullResponse/neverError is on.
 */
async function executeOnce(
  config: Record<string, unknown>,
  credential: ResolvedCredential | null,
  signal: AbortSignal,
  input: unknown,
): Promise<unknown> {
  const method = String(config.method ?? "GET");
  const rawUrl = String(config.url ?? "");

  // Build headers
  const headers = new Headers();
  const lowercaseHeaders = config.lowercaseHeaders !== false;

  if (config.sendHeaders) {
    if (config.specifyHeaders === "json" && typeof config.jsonHeaders === "string") {
      try {
        const parsed = JSON.parse(config.jsonHeaders) as Record<string, unknown>;
        for (const [k, v] of Object.entries(parsed)) {
          headers.set(k, String(v));
        }
      } catch {
        // Ignore invalid JSON headers
      }
    } else if (config.headers && typeof config.headers === "object") {
      for (const [k, v] of Object.entries(config.headers as Record<string, unknown>)) {
        headers.set(k, String(v));
      }
    }
  }

  // Default User-Agent when the user did not set one
  if (!headers.has("user-agent")) {
    headers.set("user-agent", "zerodot");
  }

  // Credential header (config headers win)
  if (credential) {
    const [name, value] = credentialHeader(credential as never);
    // Check if header exists (case-insensitive)
    const existingName = [...headers.keys()].find((k) => k.toLowerCase() === name.toLowerCase());
    if (!existingName) {
      headers.set(name, value);
    }
  }

  // Lowercase header names if requested (default: true)
  if (lowercaseHeaders) {
    const entries = [...headers.entries()];
    for (const [k, v] of entries) {
      if (k !== k.toLowerCase()) {
        headers.delete(k);
        headers.set(k.toLowerCase(), v);
      }
    }
  }

  // Build URL with query parameters
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new Error(`Invalid URL: ${rawUrl}`);
  }

  if (config.sendQuery) {
    const arrayFormat = config.arrayFormat as string | undefined;
    if (config.specifyQuery === "json" && typeof config.jsonQuery === "string") {
      try {
        const parsed = JSON.parse(config.jsonQuery) as Record<string, unknown>;
        appendQueryParams(url.searchParams, parsed, arrayFormat);
      } catch {
        // Ignore invalid JSON
      }
    } else if (config.query && typeof config.query === "object") {
      appendQueryParams(url.searchParams, config.query as Record<string, unknown>, arrayFormat);
    }
  }

  // Build body
  let body: string | Buffer | FormData | undefined;
  if (config.sendBody && method !== "GET" && method !== "HEAD") {
    const ct = String(config.contentType ?? "json");
    if (ct === "json") {
      if (config.specifyBody === "json" && typeof config.jsonBody === "string") {
        body = config.jsonBody;
        if (!headers.has("content-type")) headers.set("content-type", "application/json");
      } else if (config.body !== undefined) {
        body = JSON.stringify(config.body);
        if (!headers.has("content-type")) headers.set("content-type", "application/json");
      }
    } else if (ct === "form-urlencoded") {
      if (config.specifyFormBody === "single" && typeof config.singleFormBody === "string") {
        body = config.singleFormBody;
      } else if (config.formBody && typeof config.formBody === "object") {
        const params = new URLSearchParams();
        for (const [k, v] of Object.entries(config.formBody as Record<string, unknown>)) {
          params.append(k, String(v));
        }
        body = params.toString();
      }
      if (!headers.has("content-type"))
        headers.set("content-type", "application/x-www-form-urlencoded");
    } else if (ct === "multipart-form-data") {
      const formData = new FormData();
      const items = Array.isArray(config.multipartBody) ? config.multipartBody : [];
      for (const item of items) {
        if (typeof item === "object" && item !== null) {
          const { name, value } = item as { name: string; value: string };
          if (name) formData.append(name, value ?? "");
        }
      }
      body = formData;
      // Don't set content-type — the runtime sets it with the boundary.
    } else if (ct === "binaryData") {
      const fieldName = String(config.inputDataFieldName ?? "");
      if (fieldName && input && typeof input === "object") {
        const binaryData = (input as Record<string, unknown>).binary;
        if (binaryData && typeof binaryData === "object") {
          const fileData = (binaryData as Record<string, unknown>)[fieldName];
          if (fileData && typeof fileData === "object") {
            const data = (fileData as Record<string, unknown>).data;
            const mimeType = (fileData as Record<string, unknown>).mimeType;
            if (typeof data === "string") {
              // Decode base64 to buffer
              body = Buffer.from(data, "base64");
              // Set Content-Type from mimeType if not already set
              if (!headers.has("content-type") && typeof mimeType === "string") {
                headers.set("content-type", mimeType);
              }
            }
          }
        }
      }
      // Default Content-Type for binary if not set
      if (!headers.has("content-type")) {
        headers.set("content-type", "application/octet-stream");
      }
    } else if (ct === "raw") {
      body = typeof config.rawBody === "string" ? config.rawBody : "";
      if (typeof config.rawContentType === "string" && config.rawContentType !== "") {
        headers.set("content-type", config.rawContentType);
      }
    }
  }

  // Redirect handling
  const redirect: "follow" | "manual" = config.followRedirects === false ? "manual" : "follow";

  // Build undici dispatcher for proxy and SSL options
  let dispatcher: Agent | ProxyAgent | undefined;
  const proxyUrl = typeof config.proxy === "string" ? config.proxy : undefined;
  const ignoreSSL = config.ignoreSSL === true;
  const connectOptions = ignoreSSL ? { rejectUnauthorized: false } : undefined;

  // Load undici only when a request runs. A static import puts it in the browser build, and it
  // reads `process` when it loads, so the page fails to start.
  const undici = proxyUrl || ignoreSSL ? await import("undici") : undefined;
  if (proxyUrl && undici) {
    dispatcher = new undici.ProxyAgent({
      uri: proxyUrl,
      ...(connectOptions ? { connect: connectOptions } : {}),
    });
  } else if (ignoreSSL && undici) {
    dispatcher = new undici.Agent({ connect: connectOptions });
  }

  // Execute the request
  const timeout = AbortSignal.timeout(
    typeof config.timeoutMs === "number" ? config.timeoutMs : 30_000,
  );

  // Use undici's fetch when dispatcher is set, otherwise use global fetch
  // Buffer is passed directly to fetch - do NOT call .toString() on it (that corrupts binary to UTF-8 text)
  const bodyForFetch = body as string | Buffer | FormData | undefined;
  let response: Response;
  if (dispatcher && undici) {
    response = (await undici.fetch(url, {
      method,
      headers,
      body: bodyForFetch,
      redirect,
      signal: AbortSignal.any([signal, timeout]),
      dispatcher,
    } as never)) as unknown as Response;
  } else {
    response = await fetch(url, {
      method,
      headers,
      body: bodyForFetch as never,
      redirect,
      signal: AbortSignal.any([signal, timeout]),
    });
  }

  const maxBytes = Math.floor(
    (Number(config.maxResponseMb) || DEFAULT_MAX_RESPONSE_MB) * 1024 * 1024,
  );
  const bytes = await readLimited(response, maxBytes);
  const responseContentType = response.headers.get("content-type") ?? "";
  const isJson = responseContentType.includes("json");
  const format = String(config.responseFormat ?? "autodetect");
  // Binary bytes decoded as text hold NUL characters. Postgres jsonb rejects those, so binary
  // responses go out as base64 `binary` data, like the file nodes.
  const asBinary =
    format === "file" || (format === "autodetect" && !isTextType(responseContentType));
  const responseText = asBinary && bytes.length > 0 ? "" : new TextDecoder().decode(bytes);

  let parsedBody: unknown = responseText;
  if (asBinary) {
    const fieldName = String(config.outputPropertyName ?? "data");
    const mimeType = responseContentType.split(";")[0]?.trim() || undefined;
    parsedBody = {
      binary: { [fieldName]: toBinary(bytes, fileNameOf(response, rawUrl), mimeType) },
    };
  } else if (format === "json" || (format === "autodetect" && isJson)) {
    if (responseText.length > 0) {
      try {
        parsedBody = JSON.parse(responseText);
      } catch {
        parsedBody = responseText;
      }
    }
  }

  const responseHeaders: Record<string, string> = {};
  for (const [k, v] of response.headers) responseHeaders[k] = v;

  const fullResp = config.fullResponse === true || config.neverError === true;
  if (fullResp) {
    // When the response is binary, put `binary` at the top level so the engine's wrapItem
    // promotes it to the item's binary property. Otherwise it stays nested inside `body`
    // and looks like plain JSON.
    return {
      status: response.status,
      ok: response.ok,
      headers: responseHeaders,
      body: parsedBody,
      ...(asBinary && typeof parsedBody === "object" && parsedBody !== null
        ? (parsedBody as { binary: unknown })
        : {}),
    };
  }
  if (!response.ok) {
    throw new Error(`Request failed with status ${response.status}: ${responseText.slice(0, 200)}`);
  }
  return parsedBody;
}

const DEFAULT_MAX_RESPONSE_MB = 50;

/** Read a body and stop with an error when it is larger than the limit. */
async function readLimited(response: Response, maxBytes: number): Promise<Uint8Array> {
  const tooLarge = () =>
    new Error(`The response is larger than ${+(maxBytes / 1024 / 1024).toFixed(2)} MB`);
  const declared = Number(response.headers.get("content-length"));
  if (declared > maxBytes) {
    await response.body?.cancel();
    throw tooLarge();
  }
  if (!response.body) return new Uint8Array();
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > maxBytes) {
      await reader.cancel();
      throw tooLarge();
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

/** True when a content type holds text. An empty type counts as text. */
function isTextType(contentType: string): boolean {
  const type = contentType.split(";")[0]?.trim().toLowerCase() ?? "";
  return (
    type === "" ||
    type.startsWith("text/") ||
    type.includes("json") ||
    type.includes("xml") ||
    type.includes("javascript") ||
    type.includes("yaml") ||
    type === "application/x-www-form-urlencoded"
  );
}

/** File name from Content-Disposition, or the last part of the URL path. */
function fileNameOf(response: Response, rawUrl: string): string {
  const disposition = response.headers.get("content-disposition") ?? "";
  const match = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(disposition);
  if (match?.[1]) {
    try {
      return decodeURIComponent(match[1]);
    } catch {
      return match[1];
    }
  }
  try {
    const last = new URL(rawUrl).pathname.split("/").filter(Boolean).pop();
    if (last) return decodeURIComponent(last);
  } catch {
    // Not a valid URL. Use the default name.
  }
  return "file";
}

/** Append query params with array format support. */
function appendQueryParams(
  params: URLSearchParams,
  data: Record<string, unknown>,
  arrayFormat?: string,
): void {
  for (const [name, value] of Object.entries(data)) {
    if (Array.isArray(value)) {
      for (let i = 0; i < value.length; i++) {
        const key =
          arrayFormat === "brackets"
            ? `${name}[]`
            : arrayFormat === "indices"
              ? `${name}[${i}]`
              : name;
        params.append(key, String(value[i]));
      }
    } else {
      params.append(name, String(value));
    }
  }
}

/** Build the scope variables for pagination expression resolution. */
function paginationScope(ctx: PaginationContext): Record<string, unknown> {
  return {
    $pageCount: ctx.pageCount,
    $response: ctx.response
      ? {
          body: ctx.response.body,
          headers: ctx.response.headers,
          statusCode: ctx.response.statusCode,
        }
      : null,
    $request: ctx.request
      ? {
          url: ctx.request.url,
          method: ctx.request.method,
          headers: ctx.request.headers,
        }
      : null,
  };
}

/** Resolve a pagination expression string with the pagination scope. */
function resolvePaginationExpression(
  template: string | undefined,
  ctx: PaginationContext,
): unknown {
  if (!template || typeof template !== "string" || !template.includes("{{")) return template;
  return resolveTemplate(template, paginationScope(ctx));
}

/**
 * Merge pagination parameters into a mutable config object. Each parameter specifies where it
 * goes (body, headers, or qs) and its value is resolved with the pagination scope.
 */
function applyPaginationParams(config: Record<string, unknown>, ctx: PaginationContext): void {
  const params = config.paginationParameters;
  if (!Array.isArray(params)) return;

  for (const param of params) {
    if (typeof param !== "object" || param === null) continue;
    const { type, name, value } = param as { type: string; name: string; value: string };
    if (!name) continue;
    const resolved = String(resolvePaginationExpression(value, ctx) ?? "");

    if (type === "qs") {
      // Add to query — we store them in config.query so executeOnce picks them up
      if (!config.sendQuery) config.sendQuery = true;
      const q = (config.query as Record<string, string> | undefined) ?? {};
      config.query = { ...q, [name]: resolved };
    } else if (type === "headers") {
      if (!config.sendHeaders) config.sendHeaders = true;
      const h = (config.headers as Record<string, string> | undefined) ?? {};
      config.headers = { ...h, [name]: resolved };
    } else if (type === "body") {
      if (!config.sendBody) config.sendBody = true;
      const contentType = String(config.contentType ?? "json");
      if (contentType === "json") {
        const b =
          typeof config.body === "object" && config.body !== null && !Array.isArray(config.body)
            ? { ...(config.body as Record<string, unknown>) }
            : {};
        b[name] = resolved;
        config.body = b;
      }
    }
  }
}

/** Decide whether pagination should stop based on the config's completion rules. */
function isPaginationComplete(
  config: Record<string, unknown>,
  fullResult: { status: number; ok: boolean; headers: Record<string, string>; body: unknown },
  ctx: PaginationContext,
): boolean {
  const when = config.paginationCompleteWhen as string | undefined;
  if (!when || when === "responseIsEmpty") {
    // Default: stop when the body is empty
    const body = fullResult.body;
    if (body === null || body === undefined) return true;
    if (typeof body === "string" && body.trim() === "") return true;
    if (Array.isArray(body) && body.length === 0) return true;
    return false;
  }
  if (when === "receiveSpecificStatusCodes") {
    const codes = String(config.statusCodesWhenComplete ?? "")
      .split(",")
      .map((s) => Number(s.trim()))
      .filter((n) => !Number.isNaN(n));
    return codes.includes(fullResult.status);
  }
  if (when === "other") {
    const expr = config.completeExpression as string | undefined;
    if (!expr) return false;
    const result = resolvePaginationExpression(expr, ctx);
    return result === true || result === "true" || result === 1;
  }
  return false;
}
