// SPDX-License-Identifier: AGPL-3.0-only

import { createHmac, createPrivateKey, sign as cryptoSign } from "node:crypto";
import { defineNode } from "@zerodot/engine";
import { z } from "zod";

/**
 * Signs a JWT token with the given algorithm, key, and payload.
 * Supports HS256/384/512 (HMAC), RS256/384/512 (RSA), ES256/384/512 (ECDSA).
 */
function signJwt(algorithm: string, key: string, payload: Record<string, unknown>): string {
  const header = { alg: algorithm, typ: "JWT" };
  const headerB64 = Buffer.from(JSON.stringify(header)).toString("base64url");
  const payloadB64 = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const signed = Buffer.from(`${headerB64}.${payloadB64}`);

  let signature: Buffer;
  const family = algorithm.slice(0, 2);
  const hash = algorithm.slice(2);

  if (family === "HS") {
    // HMAC
    const hashAlg = `sha${hash}`;
    signature = createHmac(hashAlg, key).update(signed).digest();
  } else {
    // RSA or ECDSA
    const privateKey = createPrivateKey(key);
    const hashAlg = `sha${hash}`;
    if (family === "ES") {
      // ECDSA with ieee-p1363 encoding
      signature = cryptoSign(hashAlg, signed, { key: privateKey, dsaEncoding: "ieee-p1363" });
    } else if (family === "RS") {
      // RSA
      signature = cryptoSign(hashAlg, signed, privateKey);
    } else {
      throw new Error(`Unsupported JWT algorithm: ${algorithm}`);
    }
  }

  const signatureB64 = signature.toString("base64url");
  return `${headerB64}.${payloadB64}.${signatureB64}`;
}

export default defineNode({
  type: "flow.respond",
  label: "Respond to Webhook",
  description: "Send the HTTP response for a webhook run",
  category: "flow",
  icon: "MailReply01Icon",
  config: z.object({
    respondWith: z
      .enum([
        "json",
        "text",
        "allIncomingItems",
        "firstIncomingItem",
        "binary",
        "redirect",
        "jwt",
        "noData",
      ])
      .default("json")
      .meta({
        title: "Respond With",
        labels: {
          json: "JSON",
          text: "Text",
          allIncomingItems: "All Incoming Items",
          firstIncomingItem: "First Incoming Item",
          binary: "Binary File",
          redirect: "Redirect",
          jwt: "JWT Token",
          noData: "No Data",
        },
        hints: {
          json: "Send the data as JSON",
          text: "Send plain text",
          allIncomingItems: "Send all input items as JSON array",
          firstIncomingItem: "Send only the first input item",
          binary: "Send binary file data",
          redirect: "Redirect to a URL",
          jwt: "Sign and send a JWT token",
          noData: "Send an empty body",
        },
      }),
    // Empty: the input of this node.
    body: z
      .unknown()
      .optional()
      .meta({
        title: "Response Body",
        ui: "fields",
        hideWhen: {
          respondWith: [
            "noData",
            "allIncomingItems",
            "firstIncomingItem",
            "binary",
            "redirect",
            "jwt",
          ],
        },
      }),
    inputDataFieldName: z
      .string()
      .optional()
      .meta({
        title: "Input Data Field Name",
        description: "The name of the incoming field with the binary data",
        hideWhen: {
          respondWith: [
            "json",
            "text",
            "redirect",
            "noData",
            "allIncomingItems",
            "firstIncomingItem",
            "jwt",
          ],
        },
      }),
    redirectUrl: z
      .string()
      .url()
      .optional()
      .meta({
        title: "Redirect URL",
        description: "The URL to redirect to",
        hideWhen: {
          respondWith: [
            "json",
            "text",
            "binary",
            "noData",
            "allIncomingItems",
            "firstIncomingItem",
            "jwt",
          ],
        },
      }),
    responseCode: z.number().int().min(100).max(599).default(200).meta({ title: "Response Code" }),
    responseHeaders: z
      .record(z.string(), z.string())
      .optional()
      .meta({ title: "Response Headers" }),
    enableResponseOutput: z.boolean().default(false).meta({
      title: "Enable Response Output",
      description: "Also send the response to an output port for downstream processing",
    }),
    putResponseInField: z.string().optional().meta({
      title: "Put Response in Field",
      description: "Wrap the response in an object with this field name",
    }),
    // JWT-specific fields
    jwtAlgorithm: z
      .enum(["HS256", "HS384", "HS512", "RS256", "RS384", "RS512", "ES256", "ES384", "ES512"])
      .default("HS256")
      .meta({
        title: "Algorithm",
        description: "The algorithm to use for signing the JWT",
        showWhen: { respondWith: ["jwt"] },
      }),
    jwtSecret: z
      .string()
      .optional()
      .meta({
        title: "Secret / Private Key",
        description: "The secret (for HMAC) or private key (for RSA/ECDSA) to sign the JWT",
        ui: "code",
        showWhen: { respondWith: ["jwt"] },
      }),
    jwtPayload: z
      .unknown()
      .optional()
      .meta({
        title: "Payload",
        description: "The JWT payload as JSON (empty: uses the input data)",
        ui: "fields",
        showWhen: { respondWith: ["jwt"] },
      }),
  }),
  defaultConfig: { respondWith: "json", responseCode: 200, enableResponseOutput: false },
  ports: { in: ["in"], out: ["out"] },
  outPorts: (config) => (config.enableResponseOutput ? ["out", "response"] : ["out"]),
  subtitle: (c) => (typeof c.respondWith === "string" ? c.respondWith : undefined),
  // The node passes its input on. The answer goes to the HTTP request of a webhook with the
  // mode "Using Respond to Webhook Node". A run that no request waits for ignores it.
  run: ({ config, input }) => {
    const headers = { ...(config.responseHeaders ?? {}) };
    const hasType = Object.keys(headers).some((name) => name.toLowerCase() === "content-type");
    let body: unknown = null;
    let status = config.responseCode;

    if (config.respondWith === "json") {
      // Always encode. A string would go out raw as text otherwise.
      const value = config.body ?? input;
      body = value === undefined ? null : JSON.stringify(value);
      if (!hasType) headers["content-type"] = "application/json";
    }
    if (config.respondWith === "text") {
      body =
        typeof (config.body ?? input) === "string"
          ? (config.body ?? input)
          : JSON.stringify(config.body ?? input);
      if (!hasType) headers["content-type"] = "text/plain; charset=utf-8";
    }
    if (config.respondWith === "allIncomingItems") {
      // Input is an array of items; send them all as JSON array.
      body = JSON.stringify(Array.isArray(input) ? input : [input]);
      if (!hasType) headers["content-type"] = "application/json";
    }
    if (config.respondWith === "firstIncomingItem") {
      // Send only the first item from the input array.
      const first = Array.isArray(input) ? input[0] : input;
      body = first === undefined ? null : JSON.stringify(first);
      if (!hasType) headers["content-type"] = "application/json";
    }
    if (config.respondWith === "binary") {
      // Send binary file data from the specified input field.
      const fieldName = config.inputDataFieldName;
      if (fieldName) {
        const inputObj = (Array.isArray(input) ? input[0] : input) as Record<
          string,
          unknown
        > | null;
        const binary = inputObj?.binary as
          | Record<string, { data: string; mimeType?: string; fileName?: string }>
          | undefined;
        const file = binary?.[fieldName];
        if (file?.data) {
          body = Buffer.from(file.data, "base64");
          if (!hasType) headers["content-type"] = file.mimeType ?? "application/octet-stream";
          if (file.fileName)
            headers["content-disposition"] = `attachment; filename="${file.fileName}"`;
        }
      }
    }
    if (config.respondWith === "redirect") {
      // Redirect to the specified URL with 301 or 302 status.
      const url = config.redirectUrl;
      if (url) {
        status = status === 200 ? 302 : status; // Default to 302 if not explicitly set.
        headers.location = url;
        body = null;
      }
    }
    if (config.respondWith === "jwt") {
      // Sign a JWT token and send it as plain text.
      const algorithm = config.jwtAlgorithm ?? "HS256";
      const key = config.jwtSecret;
      if (!key) {
        throw new Error("JWT signing requires a secret or private key");
      }
      const payload = (config.jwtPayload ?? input) as Record<string, unknown>;
      if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
        throw new Error("JWT payload must be a JSON object");
      }
      body = signJwt(algorithm, key, payload);
      if (!hasType) headers["content-type"] = "text/plain; charset=utf-8";
    }

    // Optionally wrap the response in a named field.
    if (config.putResponseInField && body !== null) {
      const wrapped = { [config.putResponseInField]: body };
      body = JSON.stringify(wrapped);
      if (!hasType) headers["content-type"] = "application/json";
    }

    return {
      port: "out",
      data: input,
      ...(config.enableResponseOutput
        ? { additionalOutputs: { response: { status, headers, body } } }
        : {}),
      respond: { status, headers, body },
    };
  },
});
