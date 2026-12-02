// SPDX-License-Identifier: AGPL-3.0-only
import { defineNode } from "@zerodot/engine";
import { z } from "zod";

const UNIT_MS = {
  seconds: 1000,
  minutes: 60_000,
  hours: 3_600_000,
  days: 86_400_000,
} as const;

const MAX_DELAY_MS = 30 * UNIT_MS.days;

const UNITS = ["seconds", "minutes", "hours", "days"] as const;

const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD"] as const;

const unitMeta = (title: string) => ({
  title,
  labels: { seconds: "Seconds", minutes: "Minutes", hours: "Hours", days: "Days" },
  hints: {
    seconds: "A number of seconds",
    minutes: "A number of minutes",
    hours: "A number of hours",
    days: "A number of days. The longest wait is 30 days",
  },
});

/** The time after which a wait for a callback ends. No timeout set: the longest wait. */
export function callbackTimeoutMs(config: {
  timeoutAmount?: number;
  timeoutUnit?: (typeof UNITS)[number];
  limitWaitTime?: boolean;
  maxWaitAmount?: number;
  maxWaitUnit?: (typeof UNITS)[number];
}): number {
  if (config.limitWaitTime && config.maxWaitAmount !== undefined) {
    return config.maxWaitAmount * UNIT_MS[config.maxWaitUnit ?? "hours"];
  }
  if (!config.timeoutAmount) return MAX_DELAY_MS;
  return config.timeoutAmount * UNIT_MS[config.timeoutUnit ?? "hours"];
}

export default defineNode({
  type: "flow.delay",
  label: "Wait",
  description:
    "Pause the workflow for a set time, until a specific time, or until a URL gets a call",
  category: "flow",
  icon: "Timer02Icon",
  config: z
    .object({
      mode: z
        .enum(["time", "webhook", "atTime", "form"])
        .default("time")
        .meta({
          title: "Resume",
          labels: {
            time: "After a time",
            webhook: "On webhook call",
            atTime: "At specified time",
            form: "On form submitted",
          },
          hints: {
            time: "Wait for a set time",
            webhook:
              "Wait until a call reaches the resume URL. The method, headers, query, and body of the call are the output",
            atTime: "Wait until a specific date and time",
            form: "Wait until a form is submitted. The form answers are the output",
          },
        }),
      amount: z
        .number()
        .min(0)
        .default(1)
        .meta({ hideWhen: { mode: ["webhook", "atTime"] } }),
      unit: z
        .enum(UNITS)
        .default("minutes")
        .meta({ ...unitMeta("Unit"), hideWhen: { mode: ["webhook", "atTime"] } }),
      at: z
        .string()
        .optional()
        .meta({
          title: "Date and Time",
          description: "ISO 8601 timestamp (e.g., 2026-12-31T23:59:59Z)",
          showWhen: { mode: ["atTime"] },
        }),
      // Webhook authentication
      auth: z
        .enum(["none", "basic", "header", "jwt"])
        .default("none")
        .meta({
          title: "Authentication",
          labels: { none: "None", basic: "Basic Auth", header: "Header Auth", jwt: "JWT Auth" },
          hints: {
            none: "Anyone with the URL can call it",
            basic: "A user name and a password",
            header: "A secret value in a request header",
            jwt: "A signed JWT token",
          },
          showWhen: { mode: ["webhook"] },
        }),
      // HTTP method for webhook
      method: z
        .enum(METHODS)
        .default("POST")
        .meta({
          title: "HTTP Method",
          hints: {
            GET: "Read data",
            POST: "Send data or create something",
            PUT: "Replace something",
            PATCH: "Change part of something",
            DELETE: "Remove something",
            HEAD: "Get the headers only",
          },
          showWhen: { mode: ["webhook"] },
        }),
      // Response code for webhook
      responseCode: z
        .number()
        .int()
        .min(100)
        .max(599)
        .default(200)
        .meta({
          title: "Response Code",
          description: "HTTP status code to return when the webhook is called",
          showWhen: { mode: ["webhook"] },
        }),
      // Limit wait time
      limitWaitTime: z.boolean().default(false).meta({
        title: "Limit Wait Time",
        description: "Set a maximum time to wait before continuing",
      }),
      maxWaitAmount: z
        .number()
        .min(0)
        .optional()
        .meta({
          title: "Max Wait Amount",
          showWhen: { limitWaitTime: [true] },
        }),
      maxWaitUnit: z
        .enum(UNITS)
        .default("hours")
        .meta({ ...unitMeta("Max Wait Unit"), showWhen: { limitWaitTime: [true] } }),
      // Timeout for webhook mode (backward compat)
      timeoutAmount: z
        .number()
        .min(0)
        .optional()
        .meta({
          title: "Timeout",
          description: "Optional. When no call comes in this time, the run goes on with timedOut",
          showWhen: { mode: ["webhook", "form"] },
        }),
      timeoutUnit: z
        .enum(UNITS)
        .default("hours")
        .meta({ ...unitMeta("Timeout unit"), showWhen: { mode: ["webhook", "form"] } }),
      // Form fields for "form" mode
      formTitle: z
        .string()
        .optional()
        .meta({
          title: "Form Title",
          description: "Title shown on the form page",
          showWhen: { mode: ["form"] },
        }),
      formDescription: z
        .string()
        .optional()
        .meta({
          title: "Form Description",
          description: "Description shown below the title",
          showWhen: { mode: ["form"] },
        }),
      formButtonLabel: z
        .string()
        .optional()
        .meta({
          title: "Button Label",
          description: "Label for the submit button",
          showWhen: { mode: ["form"] },
        }),
      formFields: z
        .array(
          z.object({
            fieldLabel: z.string().min(1),
            key: z.string().optional(),
            fieldType: z
              .enum([
                "text",
                "number",
                "email",
                "textarea",
                "dropdown",
                "checkbox",
                "radio",
                "password",
                "date",
              ])
              .default("text"),
            placeholder: z.string().optional(),
            requiredField: z.boolean().default(false),
            fieldOptions: z
              .object({
                values: z.array(z.object({ option: z.string() })),
              })
              .optional()
              .meta({
                showWhen: {
                  fieldType: ["dropdown", "checkbox", "radio"],
                },
              }),
          }),
        )
        .default([])
        .meta({
          title: "Form Fields",
          description: "Fields to show on the form",
          showWhen: { mode: ["form"] },
        }),
    })
    .refine((c) => {
      if (c.mode === "webhook") {
        return callbackTimeoutMs(c) <= MAX_DELAY_MS;
      }
      if (c.mode === "atTime") {
        if (!c.at) return true;
        const target = Date.parse(c.at);
        if (Number.isNaN(target)) return false;
        const waitMs = target - Date.now();
        return waitMs <= MAX_DELAY_MS;
      }
      if (c.mode === "form") {
        return callbackTimeoutMs(c) <= MAX_DELAY_MS;
      }
      return c.amount * UNIT_MS[c.unit] <= MAX_DELAY_MS;
    }, "The longest wait is 30 days"),
  defaultConfig: {
    mode: "time",
    amount: 1,
    unit: "minutes",
    auth: "none",
    method: "POST",
    responseCode: 200,
    formFields: [],
  },
  ports: { in: ["in"], out: ["out"] },
  credentialTypes: ["http.basic", "http.header", "jwt.auth"],
  credentialRules: {
    "http.basic": { showWhen: { auth: ["basic"] } },
    "http.header": { showWhen: { auth: ["header"] } },
    "jwt.auth": { showWhen: { auth: ["jwt"] } },
  },
  subtitle: (config) => {
    if (config.mode === "webhook") return "On webhook call";
    if (config.mode === "form") return "On form submitted";
    if (config.mode === "atTime")
      return typeof config.at === "string" ? `At ${config.at}` : "At specified time";
    return typeof config.amount === "number" || typeof config.amount === "string"
      ? `${config.amount} ${String(config.unit ?? "")}`
      : undefined;
  },
  waitsForCallback: (config) => config.mode === "webhook",
  waitForm: (config) => {
    if (config.mode !== "form") return null;
    const fields = (config.formFields as Array<Record<string, unknown>>) ?? [];
    if (fields.length === 0) return null;
    return {
      title: config.formTitle as string | undefined,
      description: config.formDescription as string | undefined,
      buttonLabel: config.formButtonLabel as string | undefined,
      fields: fields.map((f) => ({
        fieldLabel: String(f.fieldLabel ?? ""),
        key: f.key as string | undefined,
        fieldType: f.fieldType as
          | "text"
          | "number"
          | "email"
          | "textarea"
          | "dropdown"
          | "checkbox"
          | "radio"
          | "password"
          | "date"
          | undefined,
        placeholder: f.placeholder as string | undefined,
        requiredField: Boolean(f.requiredField),
        fieldOptions: f.fieldOptions as { values: { option: string }[] } | undefined,
      })),
    };
  },
  // The node does not wait. The engine stops the run, and the worker resumes it at this time.
  // In webhook mode the time is the timeout. A call to the resume URL ends the wait sooner.
  // In form mode the time is the timeout. A form submission ends the wait sooner.
  run: ({ config, input, resumeUrl }) => {
    if (config.mode === "webhook") {
      if (!resumeUrl) {
        throw new Error("This worker cannot wait for a call. Set ZERODOT_BASE_URL on the worker");
      }
      return {
        port: "out",
        data: { timedOut: true },
        waitUntil: Date.now() + callbackTimeoutMs(config),
      };
    }
    if (config.mode === "form") {
      if (!resumeUrl) {
        throw new Error("This worker cannot show a form. Set ZERODOT_BASE_URL on the worker");
      }
      const fields = (config.formFields as unknown[]) ?? [];
      if (fields.length === 0) {
        throw new Error("Add at least one field to the form");
      }
      return {
        port: "out",
        data: input,
        waitUntil: Date.now() + callbackTimeoutMs(config),
      };
    }
    if (config.mode === "atTime") {
      if (!config.at) {
        throw new Error("Specify a date and time in ISO 8601 format");
      }
      const target = Date.parse(config.at);
      if (Number.isNaN(target)) {
        throw new Error("Invalid date format. Use ISO 8601 (e.g., 2026-12-31T23:59:59Z)");
      }
      const waitMs = target - Date.now();
      if (waitMs <= 0) {
        return { port: "out", data: input };
      }
      return {
        port: "out",
        data: input,
        waitUntil: target,
      };
    }
    return {
      port: "out",
      data: input,
      waitUntil: Date.now() + config.amount * UNIT_MS[config.unit],
    };
  },
});
