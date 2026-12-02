// SPDX-License-Identifier: AGPL-3.0-only
import { defineNode } from "@zerodot/engine";
import { z } from "zod";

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
          noData: "No Data",
        },
        hints: {
          json: "Send the data as JSON",
          text: "Send plain text",
          allIncomingItems: "Send all input items as JSON array",
          firstIncomingItem: "Send only the first input item",
          binary: "Send binary file data",
          redirect: "Redirect to a URL",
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
          respondWith: ["noData", "allIncomingItems", "firstIncomingItem", "binary", "redirect"],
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
          ],
        },
      }),
    responseCode: z.number().int().min(100).max(599).default(200).meta({ title: "Response Code" }),
    responseHeaders: z
      .record(z.string(), z.string())
      .optional()
      .meta({ title: "Response Headers" }),
    putResponseInField: z.string().optional().meta({
      title: "Put Response in Field",
      description: "Wrap the response in an object with this field name",
    }),
  }),
  defaultConfig: { respondWith: "json", responseCode: 200 },
  ports: { in: ["in"], out: ["out"] },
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

    // Optionally wrap the response in a named field.
    if (config.putResponseInField && body !== null) {
      const wrapped = { [config.putResponseInField]: body };
      body = JSON.stringify(wrapped);
      if (!hasType) headers["content-type"] = "application/json";
    }

    return {
      port: "out",
      data: input,
      respond: { status, headers, body },
    };
  },
});
