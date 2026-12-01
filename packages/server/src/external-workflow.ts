// SPDX-License-Identifier: AGPL-3.0-only
import { type Graph, type GraphEdge, type GraphNode, parseExpression } from "@zerodot/engine";
import { z } from "zod";

/**
 * Converts a workflow that another automation tool exported (a JSON object with `nodes` and
 * `connections` by node name) into a zerodot graph. It runs in the browser on paste. A node type
 * with no match becomes a No Operation node with a note. Each node that needs a check gets a note.
 * Pure: no network, no catalog.
 */

const externalNodeSchema = z.object({
  id: z.string().optional(),
  name: z.string().min(1),
  type: z.string().min(1),
  typeVersion: z.number().optional(),
  position: z.tuple([z.number(), z.number()]).optional(),
  parameters: z.record(z.string(), z.unknown()).optional(),
  credentials: z.record(z.string(), z.unknown()).optional(),
  disabled: z.boolean().optional(),
  notes: z.string().optional(),
  notesInFlow: z.boolean().optional(),
  onError: z.string().optional(),
  continueOnFail: z.boolean().optional(),
  retryOnFail: z.boolean().optional(),
  maxTries: z.number().optional(),
  waitBetweenTries: z.number().optional(),
  alwaysOutputData: z.boolean().optional(),
  executeOnce: z.boolean().optional(),
});

const connectionSchema = z.object({
  node: z.string(),
  type: z.string().optional(),
  index: z.number().int().min(0).default(0),
});

const externalWorkflowSchema = z.object({
  name: z.string().optional(),
  nodes: z.array(externalNodeSchema).min(1),
  connections: z
    .record(
      z.string(),
      z.record(z.string(), z.array(z.array(connectionSchema).nullable().optional())),
    )
    .default({}),
  settings: z.object({ timezone: z.string().optional() }).optional(),
});

type ExternalNode = z.infer<typeof externalNodeSchema>;
type Params = Record<string, unknown>;

export type ConvertedWorkflow = {
  /** The name of the workflow in the file, when it has one. */
  name: string | null;
  graph: Graph;
  /** The names of the nodes that got a note to check them. */
  checks: string[];
  /** How many nodes had no zerodot match and became No Operation nodes. */
  placeholders: number;
};

export type ConvertOptions = {
  /** The default config of an installed node type. Converted fields go on top of it. */
  defaultConfig?: (type: string) => Record<string, unknown> | undefined;
  /** The nodes that are installed or can be installed. Package nodes are matched against them. */
  nodes?: CatalogNode[];
  /** The config fields of an installed node type. Undefined when it is not installed. */
  fields?: (type: string) => ConfigField[] | undefined;
};

// ---- Values and expressions ----

const isRecord = (value: unknown): value is Params =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Names that the other tool knows and zerodot does not. An expression with one needs a check. */
const UNKNOWN_NAMES =
  /\$(now|today|workflow|prevNode|runIndex|itemIndex|parameter|binary|jmespath|if|max|min|items|position)\b|\bDateTime\b|\bMath\.|\bJSON\./;

type Root = "$input" | "$item";

/** A reference to the output of another node: `$('Name')…`, `$node["Name"]…`, `$node.Name…`. */
const NODE_REF =
  /\$\(\s*(['"])(.+?)\1\s*\)(?:\.(?:item|first\(\)|last\(\)|all\(\)|itemMatching\([^)]*\)))?(?:\.json)?|\$node\[\s*(['"])(.+?)\3\s*\](?:\.json)?|\$node\.([A-Za-z_]\w*)(?:\.json)?/g;

/** One expression body in the zerodot names. */
function convertBody(body: string, root: Root): string {
  return body
    .replace(
      NODE_REF,
      (_match, _q1: string, call?: string, _q2?: string, bracket?: string, dotted?: string) =>
        `$node[${JSON.stringify(call ?? bracket ?? dotted ?? "")}].data`,
    )
    .replace(/\$input\.(?:item|first\(\)|last\(\)|all\(\))(?:\.json)?/g, root)
    .replace(/\$json\b/g, root)
    .replace(/\$execution\.id\b/g, "$run.id");
}

type Issues = { expression: boolean };

/** A text of the other tool: `=` starts an expression with `{{ }}` parts. */
function convertText(text: string, root: Root, issues: Issues): string {
  if (!text.startsWith("=")) return text;
  const source = text.slice(1);
  if (!source.includes("{{")) return source;
  return source.replace(/\{\{([\s\S]*?)\}\}/g, (_match, body: string) => {
    const next = convertBody(body, root).trim();
    if (UNKNOWN_NAMES.test(next)) issues.expression = true;
    try {
      parseExpression(next);
    } catch {
      issues.expression = true;
    }
    return `{{ ${next} }}`;
  });
}

/** Converts every text in a value. Objects and lists keep their shape. */
function convertValue(value: unknown, root: Root, issues: Issues): unknown {
  if (typeof value === "string") return convertText(value, root, issues);
  if (Array.isArray(value)) return value.map((item) => convertValue(item, root, issues));
  if (isRecord(value)) {
    // A resource locator holds the value in `value`.
    if (value.__rl === true) return convertValue(value.value, root, issues);
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, convertValue(item, root, issues)]),
    );
  }
  return value;
}

/** The text of an operand inside an expression: the expression itself, or a literal. */
function operand(value: unknown, root: Root, issues: Issues): string {
  if (typeof value === "string") {
    const whole = value.match(/^=\s*\{\{([\s\S]*)\}\}\s*$/);
    if (whole?.[1] !== undefined && !whole[1].includes("{{")) {
      const next = convertBody(whole[1], root).trim();
      if (UNKNOWN_NAMES.test(next)) issues.expression = true;
      return `(${next})`;
    }
    const text = convertText(value, root, issues);
    if (text.includes("{{")) {
      issues.expression = true;
      return JSON.stringify(text);
    }
    return /^-?\d+(\.\d+)?$/.test(text) ? text : JSON.stringify(text);
  }
  if (value === undefined) return "null";
  return JSON.stringify(value);
}

/** One condition as an expression. Null when zerodot has no operator for it. */
function conditionText(
  left: string,
  right: string,
  operation: string,
  negate = false,
): string | null {
  const parts: Record<string, string> = {
    equals: `${left} == ${right}`,
    equal: `${left} == ${right}`,
    notEquals: `${left} != ${right}`,
    notEqual: `${left} != ${right}`,
    gt: `${left} > ${right}`,
    larger: `${left} > ${right}`,
    lt: `${left} < ${right}`,
    smaller: `${left} < ${right}`,
    gte: `${left} >= ${right}`,
    largerEqual: `${left} >= ${right}`,
    lte: `${left} <= ${right}`,
    smallerEqual: `${left} <= ${right}`,
    after: `${left} > ${right}`,
    before: `${left} < ${right}`,
    contains: `${left}.includes(${right})`,
    notContains: `!${left}.includes(${right})`,
    startsWith: `${left}.startsWith(${right})`,
    notStartsWith: `!${left}.startsWith(${right})`,
    endsWith: `${left}.endsWith(${right})`,
    notEndsWith: `!${left}.endsWith(${right})`,
    exists: `${left} != null`,
    notExists: `${left} == null`,
    isNotEmpty: `(${left} != null && ${left} != "")`,
    notEmpty: `(${left} != null && ${left} != "")`,
    empty: `(${left} == null || ${left} == "")`,
    isEmpty: `(${left} == null || ${left} == "")`,
    true: `${left} == true`,
    false: `${left} == false`,
  };
  const text = parts[operation];
  if (text === undefined) return null;
  return negate ? `!(${text})` : text;
}

type Condition = { left: unknown; right: unknown; operation: string };

/** The conditions of an If, Filter, or Switch rule, in the new and in the old layout. */
function readConditions(params: Params): { list: Condition[]; joiner: "&&" | "||" } {
  const conditions = params.conditions;
  if (isRecord(conditions) && Array.isArray(conditions.conditions)) {
    const list = conditions.conditions.filter(isRecord).map((item) => {
      const operator = isRecord(item.operator) ? item.operator : {};
      return {
        left: item.leftValue,
        right: item.rightValue,
        operation: typeof operator.operation === "string" ? operator.operation : "equals",
      };
    });
    return { list, joiner: conditions.combinator === "or" ? "||" : "&&" };
  }
  // The old layout: lists of { value1, operation, value2 } by data type.
  const list: Condition[] = [];
  if (isRecord(conditions)) {
    for (const group of Object.values(conditions)) {
      if (!Array.isArray(group)) continue;
      for (const item of group.filter(isRecord)) {
        list.push({
          left: item.value1,
          right: item.value2,
          operation: typeof item.operation === "string" ? item.operation : "equal",
        });
      }
    }
  }
  return { list, joiner: params.combineOperation === "any" ? "||" : "&&" };
}

/** One expression body for each condition. `ok` is false when a part has no match. */
function conditionParts(
  conditions: { list: Condition[]; joiner: "&&" | "||" },
  root: Root,
  issues: Issues,
): { parts: string[]; ok: boolean } {
  let ok = true;
  const parts = conditions.list.map((condition) => {
    const left = operand(condition.left, root, issues);
    const right = operand(condition.right, root, issues);
    const text = conditionText(left, right, condition.operation);
    if (text === null) {
      ok = false;
      // The value that does not change the result: true for AND, false for OR.
      return conditions.joiner === "||" ? "false" : "true";
    }
    return text;
  });
  return { parts, ok };
}

/** The conditions as one expression body. `ok` is false when a part has no match. */
function conditionsBody(
  conditions: { list: Condition[]; joiner: "&&" | "||" },
  root: Root,
  issues: Issues,
): { body: string; ok: boolean } {
  const { parts, ok } = conditionParts(conditions, root, issues);
  if (parts.length === 0) return { body: "true", ok: false };
  return { body: parts.join(` ${conditions.joiner} `), ok };
}

// ---- Node mappers ----

type Mapped = {
  type: string;
  config: Record<string, unknown>;
  /** The zerodot output port of an output index. Default "out". */
  out?: (index: number) => string;
  /** The zerodot input port of an input index. Default "in". */
  in?: (index: number) => string;
  /** Why a person must check this node. */
  checks?: string[];
};

type MapContext = { node: ExternalNode; params: Params; issues: Issues; timezone?: string };
type Mapper = (context: MapContext) => Mapped;

const SET_AGAIN = "Set the fields of this node again. Only the node type came over.";
const str = (value: unknown, fallback = ""): string =>
  typeof value === "string" ? value : fallback;
const num = (value: unknown, fallback: number): number =>
  typeof value === "number" && Number.isFinite(value) ? value : fallback;
const pairs = (value: unknown): { name: string; value: unknown }[] => {
  const list = isRecord(value) && Array.isArray(value.parameters) ? value.parameters : [];
  return list
    .filter(isRecord)
    .filter((item) => typeof item.name === "string" && item.name !== "")
    .map((item) => ({ name: String(item.name), value: item.value }));
};

/** A node with defaults only. */
const typeOnly =
  (type: string, check: string = SET_AGAIN): Mapper =>
  () => ({ type, config: {}, checks: [check] });

/** Converts JSON text when it holds no expression, so a body becomes fields. */
function jsonOrText(text: string): unknown {
  if (text.includes("{{")) return text;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function cronOfRule(params: Params, checks: string[]): string {
  const rule = isRecord(params.rule) ? params.rule : {};
  const intervals = Array.isArray(rule.interval) ? rule.interval.filter(isRecord) : [];
  if (intervals.length > 1) checks.push("Only the first schedule rule came over.");
  const item = intervals[0] ?? {};
  const field = str(item.field, "days");
  const minute = num(item.triggerAtMinute, 0);
  const hour = num(item.triggerAtHour, 0);
  switch (field) {
    case "cronExpression": {
      const parts = str(item.expression).trim().split(/\s+/);
      // zerodot uses five fields. Six fields start with seconds.
      if (parts.length === 6) {
        checks.push("The schedule had seconds. zerodot runs once a minute at most.");
        return parts.slice(1).join(" ");
      }
      return parts.join(" ") || "0 * * * *";
    }
    case "seconds":
      checks.push("The schedule ran every few seconds. zerodot runs once a minute at most.");
      return "* * * * *";
    case "minutes":
      return `*/${num(item.minutesInterval, 5)} * * * *`;
    case "hours":
      return `${minute} */${num(item.hoursInterval, 1)} * * *`;
    case "weeks": {
      const days = Array.isArray(item.triggerAtDay) ? item.triggerAtDay : [0];
      return `${minute} ${hour} * * ${days.join(",") || "0"}`;
    }
    case "months":
      return `${minute} ${hour} ${num(item.triggerAtDayOfMonth, 1)} */${num(item.monthsInterval, 1)} *`;
    default: {
      const every = num(item.daysInterval, 1);
      return `${minute} ${hour} ${every === 1 ? "*" : `*/${every}`} * *`;
    }
  }
}

function cronOfOldTrigger(params: Params, checks: string[]): string {
  const times = isRecord(params.triggerTimes) ? params.triggerTimes : {};
  const item = Array.isArray(times.item) ? times.item.filter(isRecord)[0] : undefined;
  if (!item) return "0 * * * *";
  const minute = num(item.minute, 0);
  const hour = num(item.hour, 0);
  switch (item.mode) {
    case "everyMinute":
      return "* * * * *";
    case "everyHour":
      return `${minute} * * * *`;
    case "everyDay":
      return `${minute} ${hour} * * *`;
    case "everyWeek":
      return `${minute} ${hour} * * ${num(item.weekday, 1)}`;
    case "everyMonth":
      return `${minute} ${hour} ${num(item.dayOfMonth, 1)} * *`;
    case "custom":
      return str(item.cronExpression).trim().split(/\s+/).slice(-5).join(" ") || "0 * * * *";
    default:
      checks.push("Check the schedule.");
      return "0 * * * *";
  }
}

const HTTP_METHODS = ["DELETE", "GET", "HEAD", "OPTIONS", "PATCH", "POST", "PUT"];
const WEBHOOK_METHODS = [...HTTP_METHODS];

const httpRequest: Mapper = ({ params, issues }) => {
  const checks: string[] = [];
  const raw = str(params.method ?? params.requestMethod, "GET").toUpperCase();
  const method = HTTP_METHODS.includes(raw) ? raw : "GET";
  if (method !== raw) checks.push(`zerodot has no ${raw} method. The node uses GET.`);
  const record = (list: { name: string; value: unknown }[]) =>
    Object.fromEntries(list.map((item) => [item.name, convertValue(item.value, "$input", issues)]));
  const query = record(pairs(params.queryParameters));
  const headers = record(pairs(params.headerParameters));

  // Body handling — map contentType to our config shape
  const contentType = str(params.contentType, "json");
  let bodyConfig: Record<string, unknown> = {};
  if (contentType === "json") {
    if (params.specifyBody === "json" || typeof params.jsonBody === "string") {
      // For imports, parse the JSON into `body` so expressions resolve properly
      const parsed = jsonOrText(String(convertValue(str(params.jsonBody), "$input", issues)));
      bodyConfig = { contentType: "json", body: parsed };
    } else {
      const fields = pairs(params.bodyParameters);
      if (fields.length > 0) {
        bodyConfig = { contentType: "json", body: record(fields) };
      }
    }
  } else if (contentType === "form-urlencoded") {
    const fields = pairs(params.bodyParameters);
    bodyConfig = {
      contentType: "form-urlencoded",
      specifyFormBody: "fields",
      formBody: record(fields),
    };
  } else if (contentType === "multipart-form-data") {
    const fields = pairs(params.bodyParameters);
    bodyConfig = {
      contentType: "multipart-form-data",
      multipartBody: fields.map((f) => ({ name: f.name, value: String(f.value) })),
    };
  } else if (contentType === "raw") {
    bodyConfig = {
      contentType: "raw",
      rawBody:
        typeof params.body === "string" ? String(convertValue(params.body, "$input", issues)) : "",
      rawContentType: str(params.rawContentType, ""),
    };
  } else if (contentType === "binaryData") {
    bodyConfig = {
      contentType: "binaryData",
      inputDataFieldName: str(params.inputDataFieldName, ""),
    };
  }

  if (typeof params.jsonQuery === "string" && params.specifyQuery === "json") {
    checks.push("The query parameters were JSON. Add them as fields.");
  }
  if (typeof params.authentication === "string" && params.authentication !== "none") {
    checks.push("Pick a credential.");
  }
  const options = isRecord(params.options) ? params.options : {};
  const response =
    isRecord(options.response) && isRecord(options.response.response)
      ? options.response.response
      : {};
  const redirect =
    isRecord(options.redirect) && isRecord(options.redirect.redirect)
      ? options.redirect.redirect
      : {};
  const pagination =
    isRecord(options.pagination) && isRecord(options.pagination.pagination)
      ? options.pagination.pagination
      : {};
  const batching =
    isRecord(options.batching) && isRecord(options.batching.batch) ? options.batching.batch : {};

  return {
    type: "http.request",
    config: {
      method,
      url: convertValue(str(params.url, "https://"), "$input", issues),
      sendQuery: Object.keys(query).length > 0,
      ...(Object.keys(query).length > 0 ? { query } : {}),
      sendHeaders: Object.keys(headers).length > 0,
      ...(Object.keys(headers).length > 0 ? { headers } : {}),
      ...(Object.keys(bodyConfig).length > 0 ? { sendBody: true, ...bodyConfig } : {}),
      timeoutMs: Math.min(300_000, Math.max(1, num(options.timeout, 30_000))),
      fullResponse: response.fullResponse === true,
      neverError: response.neverError === true ? true : undefined,
      responseFormat:
        str(response.responseFormat, "autodetect") !== "autodetect"
          ? str(response.responseFormat, "autodetect")
          : undefined,
      ...(redirect.followRedirects !== undefined
        ? { followRedirects: redirect.followRedirects === true }
        : {}),
      ...(redirect.maxRedirects !== undefined
        ? { maxRedirects: num(redirect.maxRedirects, 21) }
        : {}),
      ...(typeof options.ignoreSSL === "boolean" ? { ignoreSSL: options.ignoreSSL } : {}),
      ...(typeof options.proxy === "string" && options.proxy !== ""
        ? { proxy: options.proxy }
        : {}),
      ...(pagination.paginationMode && pagination.paginationMode !== "off"
        ? {
            paginationMode: pagination.paginationMode,
            ...(typeof pagination.nextURL === "string" ? { nextURL: pagination.nextURL } : {}),
            ...(pagination.limitPagesFetched === true
              ? { limitPagesFetched: true, maxPages: num(pagination.maxRequests, 100) }
              : {}),
          }
        : {}),
      ...(typeof batching.batchSize === "number" ? { batchSize: batching.batchSize } : {}),
      ...(typeof batching.batchInterval === "number"
        ? { batchInterval: batching.batchInterval }
        : {}),
    },
    checks,
  };
};

const webhook: Mapper = ({ params }) => {
  const rawMethod = Array.isArray(params.httpMethod) ? params.httpMethod[0] : params.httpMethod;
  const method = str(rawMethod, "GET").toUpperCase();
  const path = str(params.path)
    .replace(/[^A-Za-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 100);
  const responseModes: Record<string, string> = {
    onReceived: "immediate",
    lastNode: "lastNode",
    responseNode: "respondNode",
  };
  const auth: Record<string, string> = { basicAuth: "basic", headerAuth: "header", jwtAuth: "jwt" };
  const authentication = auth[str(params.authentication)] ?? "none";
  return {
    type: "trigger.webhook",
    config: {
      httpMethod: WEBHOOK_METHODS.includes(method) ? method : "POST",
      path: path || crypto.randomUUID(),
      authentication,
      responseMode: responseModes[str(params.responseMode)] ?? "immediate",
    },
    checks: authentication === "none" ? [] : ["Pick a credential."],
  };
};

const ifNode: Mapper = ({ params, issues }) => {
  const conditions = readConditions(params);
  const { parts, ok: partsOk } = conditionParts(conditions, "$input", issues);
  const ok = partsOk && parts.length > 0;
  // One expression. With many conditions each one is in parentheses.
  const body =
    parts.length > 1
      ? parts.map((part) => `(${part})`).join(` ${conditions.joiner} `)
      : (parts[0] ?? "true");
  return {
    type: "logic.if",
    config: { condition: `{{ ${body} }}` },
    out: (index) => (index === 1 ? "false" : "true"),
    checks: ok ? [] : ["A condition has no zerodot operator. Write it again."],
  };
};

const filter: Mapper = ({ params, issues }) => {
  const { body, ok } = conditionsBody(readConditions(params), "$item", issues);
  return {
    type: "data.filter",
    config: { list: "{{ $input }}", condition: `{{ ${body} }}` },
    out: () => "out",
    checks: ok ? [] : ["A condition has no zerodot operator. Write it again."],
  };
};

const switchNode: Mapper = ({ params, issues }) => {
  if (params.mode === "expression") {
    const count = Math.max(1, Math.min(20, num(params.numberOutputs, 4)));
    const cases = Array.from({ length: count }, (_, index) => String(index));
    return {
      type: "logic.switch",
      config: { value: operandTemplate(params.output, issues), cases },
      out: (index) => cases[index] ?? "default",
    };
  }
  const rulesBox = isRecord(params.rules) ? params.rules : {};
  const rules = (
    Array.isArray(rulesBox.values)
      ? rulesBox.values
      : Array.isArray(rulesBox.rules)
        ? rulesBox.rules
        : []
  ).filter(isRecord);
  const all = rules.map((rule) => readConditions(rule));
  // Every rule tests one value for equality: the cases are the values.
  const first = all[0]?.list[0];
  const sameLeft =
    first !== undefined &&
    all.every(
      (rule) =>
        rule.list.length === 1 &&
        ["equals", "equal"].includes(rule.list[0]?.operation ?? "") &&
        JSON.stringify(rule.list[0]?.left) === JSON.stringify(first.left),
    );
  const options = isRecord(params.options) ? params.options : {};
  const fallback = options.fallbackOutput === "extra" ? rules.length : -1;
  const checks: string[] = [];
  if (sameLeft) {
    const cases = all.map((rule, index) => {
      const right = rule.list[0]?.right;
      const text = typeof right === "string" ? convertText(right, "$input", issues) : String(right);
      return text === "" || text === "default" ? `case ${index + 1}` : text;
    });
    if (new Set(cases).size === cases.length && cases.length > 0) {
      return {
        type: "logic.switch",
        config: { value: `{{ ${operand(first.left, "$input", issues)} }}`, cases },
        out: (index) => (index === fallback ? "default" : (cases[index] ?? "default")),
      };
    }
  }
  // Any other rules: one expression gives the number of the first rule that matches.
  const cases = rules.map((rule, index) => {
    const key = str(rule.outputKey).trim();
    return rule.renameOutput === true && key !== "" && key !== "default" ? key : String(index);
  });
  const unique = new Set(cases).size === cases.length ? cases : rules.map((_, i) => String(i));
  const branches = all.map((rule, index) => {
    const { body, ok } = conditionsBody(rule, "$input", issues);
    if (!ok) checks.push("A rule has no zerodot operator. Write it again.");
    return `(${body}) ? ${JSON.stringify(unique[index])} : `;
  });
  if (unique.length === 0) {
    return { type: "logic.switch", config: {}, checks: ["Add the cases again."] };
  }
  return {
    type: "logic.switch",
    config: { value: `{{ ${branches.join("")}"default" }}`, cases: unique },
    out: (index) => (index === fallback ? "default" : (unique[index] ?? "default")),
    checks,
  };
};

/** A value as a `{{ }}` template. */
function operandTemplate(value: unknown, issues: Issues): string {
  return `{{ ${operand(value, "$input", issues)} }}`;
}

const setNode: Mapper = ({ params, issues }) => {
  const fields: Record<string, unknown> = {};
  const checks: string[] = [];
  const assignments = isRecord(params.assignments) ? params.assignments.assignments : undefined;
  if (Array.isArray(assignments)) {
    for (const item of assignments.filter(isRecord)) {
      const name = str(item.name);
      if (!name) continue;
      const value = convertValue(item.value, "$input", issues);
      fields[name] =
        item.type === "number" && typeof value === "string" && /^-?\d+(\.\d+)?$/.test(value)
          ? Number(value)
          : value;
    }
    return {
      type: "data.set",
      config: { fields, keepInput: params.includeOtherFields === true },
      checks,
    };
  }
  if (params.mode === "raw") {
    const parsed = jsonOrText(String(convertValue(str(params.jsonOutput), "$input", issues)));
    if (isRecord(parsed)) Object.assign(fields, parsed);
    else checks.push("The fields were JSON with expressions. Add them as fields.");
    return {
      type: "data.set",
      config: { fields, keepInput: params.includeOtherFields === true },
      checks,
    };
  }
  // The old layout: lists of { name, value } by data type.
  const values = isRecord(params.values) ? params.values : {};
  for (const group of Object.values(values)) {
    if (!Array.isArray(group)) continue;
    for (const item of group.filter(isRecord)) {
      const name = str(item.name);
      if (name) fields[name] = convertValue(item.value, "$input", issues);
    }
  }
  return { type: "data.set", config: { fields, keepInput: params.keepOnlySet !== true } };
};

const CODE_CHECK =
  "Check the code. zerodot gives the whole input as $input, not a list of items with json.";

const code: Mapper = ({ params }) => {
  if (params.language === "python" || params.language === "pythonNative") {
    return {
      type: "flow.noop",
      config: {},
      checks: [`zerodot runs JavaScript only. The Python code was:\n${str(params.pythonCode)}`],
    };
  }
  const source = str(params.jsCode ?? params.functionCode).trim();
  return {
    type: "code.js",
    config: { code: source || "return $input;", timeoutMs: 10_000 },
    checks: [CODE_CHECK],
  };
};

const merge: Mapper = ({ params }) => {
  const checks: string[] = [];
  let mode = "append";
  let matchFields: { field1: string; field2?: string }[] | undefined;
  const raw = str(params.mode, "append");
  if (raw === "combine" || raw === "combineByFields" || raw === "mergeByKey") {
    const by = str(params.combineBy, "combineByFields");
    if (raw === "mergeByKey") {
      mode = "combineByField";
      matchFields = [{ field1: str(params.propertyName1), field2: str(params.propertyName2) }];
    } else if (by === "combineByPosition") mode = "combineByPosition";
    else if (by === "combineAll") mode = "combineAll";
    else {
      mode = "combineByField";
      const advanced = isRecord(params.mergeByFields) ? params.mergeByFields.values : undefined;
      matchFields = Array.isArray(advanced)
        ? advanced.filter(isRecord).map((item) => ({
            field1: str(item.field1),
            field2: str(item.field2),
          }))
        : str(params.fieldsToMatchString)
            .split(",")
            .map((field) => field.trim())
            .filter(Boolean)
            .map((field) => ({ field1: field }));
    }
  } else if (raw === "mergeByIndex" || raw === "combineByPosition") mode = "combineByPosition";
  else if (raw === "multiplex" || raw === "combineAll") mode = "combineAll";
  else if (raw === "chooseBranch" || raw === "passThrough") mode = "chooseBranch";
  else if (raw === "combineBySql") checks.push("zerodot has no SQL merge. Pick a mode again.");
  const inputs = Math.max(2, Math.min(10, num(params.numberInputs, 2)));
  return {
    type: "data.merge",
    config: {
      mode,
      numberInputs: inputs,
      ...(matchFields && matchFields.length > 0 ? { matchFields } : {}),
    },
    in: (index) => `input${index + 1}`,
    checks,
  };
};

const wait: Mapper = ({ params }) => {
  if (params.resume === "webhook") return { type: "flow.delay", config: { mode: "webhook" } };
  const units = ["seconds", "minutes", "hours", "days"];
  const unit = str(params.unit, "hours");
  const checks = params.resume === "specificTime" ? ["Set the time to wait again."] : [];
  return {
    type: "flow.delay",
    config: {
      mode: "time",
      amount: num(params.amount, 1),
      unit: units.includes(unit) ? unit : "hours",
    },
    checks,
  };
};

const loop: Mapper = ({ params, node }) => {
  const modern = (node.typeVersion ?? 1) >= 3;
  return {
    type: "flow.loop",
    config: { list: "{{ $input }}", batchSize: Math.max(1, num(params.batchSize, 1)) },
    out: (index) => (modern ? (index === 0 ? "done" : "loop") : "loop"),
    checks: [
      "In the loop, read the batch with $input.items or the item with $input.item.",
      ...(modern ? [] : ["Connect the done output again."]),
    ],
  };
};

const respond: Mapper = ({ params, issues }) => {
  const options = isRecord(params.options) ? params.options : {};
  const raw = str(params.respondWith, "firstIncomingItem");
  const checks: string[] = [];
  let respondWith = "json";
  let body: unknown;
  if (raw === "text") {
    respondWith = "text";
    body = convertValue(str(params.responseBody), "$input", issues);
  } else if (raw === "noData") respondWith = "noData";
  else if (raw === "json") {
    body = jsonOrText(String(convertValue(str(params.responseBody), "$input", issues)));
  } else if (raw !== "firstIncomingItem" && raw !== "allIncomingItems") {
    checks.push("zerodot answers with JSON, text, or no data. Check the answer.");
  }
  const headerEntries =
    isRecord(options.responseHeaders) && Array.isArray(options.responseHeaders.entries)
      ? options.responseHeaders.entries.filter(isRecord)
      : [];
  const headers = Object.fromEntries(
    headerEntries.map((item) => [
      str(item.name),
      String(convertValue(str(item.value), "$input", issues)),
    ]),
  );
  return {
    type: "flow.respond",
    config: {
      respondWith,
      ...(body !== undefined && body !== "" ? { body } : {}),
      responseCode: num(options.responseCode, 200),
      ...(headerEntries.length > 0 ? { responseHeaders: headers } : {}),
    },
    checks,
  };
};

const mappers: Record<string, Mapper> = {
  // Triggers
  manualTrigger: () => ({ type: "trigger.manual", config: {} }),
  start: () => ({ type: "trigger.manual", config: {} }),
  scheduleTrigger: (context) => {
    const checks: string[] = [];
    const expression = cronOfRule(context.params, checks);
    return {
      type: "trigger.cron",
      config: { expression, ...(context.timezone ? { timezone: context.timezone } : {}) },
      checks,
    };
  },
  cron: (context) => {
    const checks: string[] = [];
    return {
      type: "trigger.cron",
      config: { expression: cronOfOldTrigger(context.params, checks) },
      checks,
    };
  },
  webhook,
  formTrigger: (context) => ({
    ...webhook(context),
    checks: ["zerodot has no form. A webhook takes the form data."],
  }),
  chatTrigger: (context) => ({
    ...webhook({ ...context, params: { ...context.params, httpMethod: "POST" } }),
    checks: ["zerodot has no chat trigger. Send the chat message as chatInput to this webhook."],
  }),
  errorTrigger: () => ({ type: "trigger.error", config: {} }),
  executeWorkflowTrigger: () => ({
    type: "trigger.manual",
    config: {},
    checks: ["Another workflow can start this workflow with no trigger. Remove this one if so."],
  }),
  // Core
  httpRequest,
  if: ifNode,
  filter,
  switch: switchNode,
  set: setNode,
  code,
  function: code,
  functionItem: code,
  noOp: () => ({ type: "flow.noop", config: {} }),
  merge,
  wait,
  splitInBatches: loop,
  respondToWebhook: respond,
  limit: ({ params }) => ({
    type: "data.limit",
    config: {
      list: "{{ $input }}",
      max: num(params.maxItems, 1),
      keep: params.keep === "lastItems" ? "last" : "first",
    },
  }),
  stopAndError: ({ params, issues }) => ({
    type: "flow.stop_and_error",
    config: {
      errorType: "message",
      errorMessage: String(convertValue(str(params.errorMessage), "$input", issues)),
    },
  }),
  executeWorkflow: typeOnly("flow.execute_workflow", "Pick the workflow to run."),
  executeCommand: ({ params, issues }) => ({
    type: "core.execute_command",
    config: { command: String(convertValue(str(params.command, "echo"), "$input", issues)) },
  }),
  rssFeedRead: ({ params, issues }) => ({
    type: "rss.read",
    config: { url: convertValue(str(params.url, "https://"), "$input", issues) },
  }),
  html: typeOnly("data.html_extract"),
  aggregate: typeOnly("data.aggregate"),
  removeDuplicates: typeOnly("data.removeDuplicates"),
  renameKeys: typeOnly("data.renameKeys"),
  sort: typeOnly("data.sort"),
  summarize: typeOnly("data.summarize"),
  xml: typeOnly("data.xml"),
  crypto: typeOnly("data.crypto"),
  dateTime: typeOnly("data.dateTime"),
  compression: typeOnly("file.compress"),
  readWriteFile: typeOnly("file.disk"),
  convertToFile: typeOnly("file.convert_to"),
  extractFromFile: typeOnly("file.extract_from"),
};

/** Supply connections of the other tool, by the zerodot supply port they go into. */
const SUPPLY_PORTS: Record<string, string> = {
  ai_languageModel: "model",
  ai_memory: "memory",
  ai_tool: "tools",
  ai_embedding: "embedding",
  ai_textSplitter: "textSplitter",
  ai_vectorStore: "vectorStore",
  ai_reranker: "reranker",
};

const STICKY_NOTE = "stickyNote";
const START_NODE = "start";

/** The part of a node type after the last dot, for example "httpRequest". */
const shortType = (type: string) => type.slice(type.lastIndexOf(".") + 1);

/** The hand-written mapper of a core node. Package nodes have none: they are matched by name. */
function mapperFor(type: string): Mapper | undefined {
  const short = shortType(type);
  const direct = mappers[short];
  if (direct) return direct;
  return undefined;
}

// ---- Package nodes: matched by name, settings copied by field name ----

/** A node that zerodot has or can install: from the installed nodes, the catalog, and the registries. */
export type CatalogNode = { type: string; label: string };

/** A field of a node config, with its allowed values when it has a fixed list. */
export type ConfigField = { name: string; values?: unknown[] };

type Kind =
  | "trigger"
  | "model"
  | "embedding"
  | "memory"
  | "vectorStore"
  | "splitter"
  | "reranker"
  | "action";

const compact = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, "");

/** Name parts of the other tool that tell the kind of a node. A tool runs as an action. */
const SOURCE_FAMILIES: { kind: Kind; prefix?: string; suffix?: string; tool?: true }[] = [
  { kind: "trigger", suffix: "Trigger" },
  { kind: "model", prefix: "lmChat" },
  { kind: "model", prefix: "lm" },
  { kind: "embedding", prefix: "embeddings" },
  { kind: "memory", prefix: "memory" },
  { kind: "vectorStore", prefix: "vectorStore" },
  { kind: "splitter", prefix: "textSplitter" },
  { kind: "reranker", prefix: "reranker" },
  { kind: "action", prefix: "tool", tool: true },
  { kind: "action", suffix: "Tool", tool: true },
];

/** The kind and the name key of a node type of the other tool. */
function sourceKey(type: string): { kind: Kind; key: string; tool: boolean } {
  const short = shortType(type);
  for (const family of SOURCE_FAMILIES) {
    let rest: string | null = null;
    if (family.prefix && short.startsWith(family.prefix)) {
      const after = short.slice(family.prefix.length);
      if (/^[A-Z0-9]/.test(after)) rest = after;
    }
    if (family.suffix && short.endsWith(family.suffix) && short.length > family.suffix.length) {
      rest = short.slice(0, -family.suffix.length);
    }
    if (rest) return { kind: family.kind, key: compact(rest), tool: family.tool === true };
  }
  return { kind: "action", key: compact(short), tool: false };
}

/** Words that say what kind of node it is, not which app. */
const GENERIC_WORDS =
  /\b(chat|model|embeddings?|text|splitter|reranker|vector|store|memory|trigger|tool|api|node)\b/gi;
const GENERIC_SEGMENTS = new Set([
  "trigger",
  "agent",
  "model",
  "embedding",
  "splitter",
  "memory",
  "tool",
  "api",
  "run",
  "database",
  "documents",
  "storage",
  "files",
  "execute",
  "bot",
  "vectorstore",
  "reranker",
  "document",
  "default",
  "manage",
]);

function zerodotKind(node: CatalogNode): Kind {
  const label = node.label.toLowerCase();
  if (node.type.startsWith("trigger.") || node.type.endsWith(".trigger")) return "trigger";
  if (label.includes("chat model")) return "model";
  if (label.includes("embeddings")) return "embedding";
  if (label.includes("text splitter")) return "splitter";
  if (label.includes("reranker")) return "reranker";
  if (label.includes("vector store") && !label.includes("tool")) return "vectorStore";
  if (label.includes("memory") && !label.includes("manager")) return "memory";
  return "action";
}

/** The name keys of a zerodot node: its label and the app parts of its type. */
function zerodotKeys(node: CatalogNode): string[] {
  const keys = new Set<string>();
  const label = compact(node.label.replace(GENERIC_WORDS, ""));
  if (label) keys.add(label);
  for (const segment of node.type.split(".")) {
    const key = compact(segment);
    if (key && !GENERIC_SEGMENTS.has(key)) keys.add(key);
  }
  return [...keys];
}

/**
 * The zerodot node type for a node type of the other tool, by name: the same kind (trigger, chat
 * model, and so on) and the same app name. `exact` is false when only a part of the name matched.
 */
export function matchNodeType(
  type: string,
  nodes: CatalogNode[],
): { type: string; exact: boolean } | null {
  const source = sourceKey(type);
  if (!source.key) return null;
  let best: { type: string; exact: boolean; score: number } | null = null;
  for (const node of nodes) {
    if (zerodotKind(node) !== source.kind) continue;
    const isTool = /tool/i.test(node.label) || node.type.includes(".tool.");
    for (const key of zerodotKeys(node)) {
      let score = 0;
      if (key === source.key) score = 100;
      else if (key.length >= 3 && (source.key.startsWith(key) || source.key.endsWith(key))) {
        score = key.length;
      } else if (
        source.key.length >= 4 &&
        (key.startsWith(source.key) || key.endsWith(source.key))
      ) {
        // "agent" finds "AI Agent". A longer zerodot name scores lower.
        score = source.key.length - (key.length - source.key.length) / 100;
      }
      if (score === 0) continue;
      if (source.tool && isTool) score += 0.5;
      if (!best || score > best.score) best = { type: node.type, exact: score >= 100, score };
    }
  }
  return best && { type: best.type, exact: best.exact };
}

/** The fields of a config from its JSON Schema. */
export function fieldsOfSchema(schema: unknown): ConfigField[] {
  const properties = isRecord(schema) && isRecord(schema.properties) ? schema.properties : {};
  return Object.entries(properties).map(([name, field]) =>
    isRecord(field) && Array.isArray(field.enum) ? { name, values: field.enum } : { name },
  );
}

const isEmpty = (value: unknown) =>
  value === undefined ||
  value === null ||
  value === "" ||
  value === "=" ||
  (Array.isArray(value) && value.length === 0) ||
  (isRecord(value) && Object.keys(value).length === 0);

/**
 * The settings of the other tool that have the name of a config field, with their expressions
 * converted. A setting can sit one level down (in `options` or `filters`, for example). A value
 * that a fixed list does not allow is left out. `missed` names the settings that did not come over.
 */
export function copySettings(
  params: Params,
  fields: ConfigField[],
): { config: Record<string, unknown>; missed: string[]; expression: boolean } {
  const issues: Issues = { expression: false };
  const config: Record<string, unknown> = {};
  const used = new Set<string>();
  const find = (name: string): { path: string; value: unknown } | undefined => {
    if (!isEmpty(params[name])) return { path: name, value: params[name] };
    for (const [key, group] of Object.entries(params)) {
      if (isRecord(group) && !isEmpty(group[name]))
        return { path: `${key}.${name}`, value: group[name] };
    }
    return undefined;
  };
  for (const field of fields) {
    const found = find(field.name);
    if (!found) continue;
    const value = convertValue(found.value, "$input", issues);
    if (field.values && !field.values.includes(value)) continue;
    config[field.name] = value;
    used.add(found.path);
  }
  const missed: string[] = [];
  for (const [key, value] of Object.entries(params)) {
    if (isEmpty(value) || used.has(key)) continue;
    if (isRecord(value)) {
      for (const [inner, innerValue] of Object.entries(value)) {
        if (!isEmpty(innerValue) && !used.has(`${key}.${inner}`)) missed.push(`${key}.${inner}`);
      }
    } else missed.push(key);
  }
  return { config, missed, expression: issues.expression };
}

/** The note for settings that did not come over. */
export const missedNote = (missed: string[]) =>
  `Settings that did not come over: ${missed.join(", ")}. Build with AI can set them from the original settings.`;

/** The note of a package node before its package is installed. */
export const PENDING_NOTE = "Install the package. Then the settings with the same names come over.";

/**
 * The API address of a template page link, for example `https://example.com/workflows/123-name/`
 * gives `https://api.example.com/api/templates/workflows/123`. Null for any other text.
 */
export function templateApiUrl(text: string): string | null {
  let url: URL;
  try {
    url = new URL(text.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "https:") return null;
  const match = url.pathname.match(/^\/workflows\/(\d+)(?:-[\w-]*)?\/?$/);
  if (!match) return null;
  const host = url.hostname.replace(/^www\./, "");
  return `https://api.${host}/api/templates/workflows/${match[1]}`;
}

/** The workflow in the answer of a template API: it can sit one or two levels down. */
export function workflowOfTemplate(body: unknown): unknown {
  let value = body;
  for (let depth = 0; depth < 3 && isRecord(value); depth++) {
    if (Array.isArray(value.nodes) && isRecord(value.connections)) return value;
    const name = typeof value.name === "string" ? value.name : undefined;
    const next = value.workflow;
    if (!isRecord(next)) return value;
    value = name && typeof next.name !== "string" ? { ...next, name } : next;
  }
  return value;
}

/** True for a value that has the shape of a workflow of the other tool. */
export function isExternalWorkflow(value: unknown): boolean {
  const parsed = externalWorkflowSchema.safeParse(value);
  return parsed.success && parsed.data.nodes.some((node) => node.type.includes("."));
}

/** The node settings that both tools have. */
function settingsOf(node: ExternalNode): Partial<GraphNode> {
  const settings: Partial<GraphNode> = {};
  if (node.disabled) settings.disabled = true;
  if (node.alwaysOutputData) settings.alwaysOutputData = true;
  if (node.executeOnce) settings.executeOnce = true;
  if (node.continueOnFail || (node.onError && node.onError !== "stopWorkflow")) {
    settings.onError = "continue";
  }
  if (node.retryOnFail) {
    settings.retry = {
      max: Math.max(1, Math.min(10, node.maxTries ?? 3)),
      backoffMs: Math.max(0, Math.min(60_000, node.waitBetweenTries ?? 1000)),
    };
  }
  return settings;
}

type ExternalConnections = z.infer<typeof externalWorkflowSchema>["connections"];

/** True when a node has at least one incoming or outgoing connection. */
function hasConnections(connections: ExternalConnections, name: string): boolean {
  const outgoing = connections[name];
  if (
    outgoing &&
    Object.values(outgoing).some((lists) => lists.some((targets) => (targets?.length ?? 0) > 0))
  ) {
    return true;
  }
  return Object.values(connections).some((outputs) =>
    Object.values(outputs).some((lists) =>
      lists.some((targets) => targets?.some((target) => target.node === name) ?? false),
    ),
  );
}

/**
 * The zerodot graph of a workflow of the other tool, or null when the value is not one.
 * Positions start at 0, 0.
 */
export function convertExternalWorkflow(
  value: unknown,
  options: ConvertOptions = {},
): ConvertedWorkflow | null {
  const parsed = externalWorkflowSchema.safeParse(value);
  if (!parsed.success || !parsed.data.nodes.some((node) => node.type.includes("."))) return null;
  const workflow = parsed.data;
  const source = workflow.nodes.filter((node) => {
    const short = shortType(node.type);
    if (short === STICKY_NOTE) return false;
    // Legacy workflows carry an unused Start node alongside a real trigger; keep it only if wired.
    if (short === START_NODE && !hasConnections(workflow.connections, node.name)) return false;
    return true;
  });
  if (source.length === 0) return null;

  const minX = Math.min(...source.map((node) => node.position?.[0] ?? 0));
  const minY = Math.min(...source.map((node) => node.position?.[1] ?? 0));
  const byName = new Map<string, { graph: GraphNode; mapped: Mapped; placeholder: boolean }>();
  const checks: string[] = [];
  const ids = new Set<string>();
  let placeholders = 0;

  source.forEach((node, index) => {
    const params = isRecord(node.parameters) ? node.parameters : {};
    const issues: Issues = { expression: false };
    const mapper = mapperFor(node.type);
    const match = mapper ? null : matchNodeType(node.type, options.nodes ?? []);
    let mapped: Mapped;
    if (mapper) {
      mapped = mapper({ node, params, issues, timezone: workflow.settings?.timezone });
    } else if (match) {
      const checks = match.exact ? [] : ["Matched by name. Check that it is the right node."];
      const fields = options.fields?.(match.type);
      let config: Record<string, unknown> = {};
      if (fields) {
        const copied = copySettings(params, fields);
        config = copied.config;
        if (copied.expression) issues.expression = true;
        if (copied.missed.length > 0) checks.push(missedNote(copied.missed));
      } else checks.push(PENDING_NOTE);
      mapped = { type: match.type, config, checks };
    } else {
      mapped = {
        type: "flow.noop",
        config: {},
        checks: [`zerodot has no node for "${node.type}". This node passes its input on.`],
      };
      placeholders++;
    }
    const notes = [...(mapped.checks ?? [])];
    if (issues.expression) notes.push("An expression uses names that zerodot does not know.");
    if (node.credentials && Object.keys(node.credentials).length > 0 && (mapper || match)) {
      if (!notes.includes("Pick a credential.")) notes.push("Pick a credential.");
    }
    const position = node.position ?? [index * 220, 0];
    // Ids must be unique. A file with copied nodes can repeat one.
    let id = node.id && node.id.length > 0 ? node.id : `n${index}`;
    if (ids.has(id)) id = `${id}_${index}`;
    ids.add(id);
    const graph: GraphNode = {
      id,
      type: mapped.type,
      name: node.name,
      // The other tool draws nodes closer together.
      position: {
        x: Math.round((position[0] - minX) * 1.25),
        y: Math.round((position[1] - minY) * 1.25),
      },
      config: { ...(options.defaultConfig?.(mapped.type) ?? {}), ...mapped.config },
      credentialId: null,
      pinned: null,
      onError: "fail",
      ...settingsOf(node),
    };
    const note = [node.notes, ...notes].filter(Boolean).join("\n");
    if (note) {
      graph.notes = note;
      graph.notesInFlow = notes.length > 0 || node.notesInFlow === true;
    }
    // A package node keeps the original settings, so they can come over after an install, and
    // Build with AI can read them.
    if (!mapper) graph.source = { type: node.type, params };
    if (notes.length > 0) checks.push(node.name);
    byName.set(node.name, { graph, mapped, placeholder: !mapper && !match });
  });

  const edges: GraphEdge[] = [];
  for (const [fromName, outputs] of Object.entries(workflow.connections)) {
    const from = byName.get(fromName);
    if (!from) continue;
    for (const [kind, lists] of Object.entries(outputs)) {
      const supplyPort = SUPPLY_PORTS[kind];
      if (kind !== "main" && !supplyPort) continue;
      lists.forEach((targets, outputIndex) => {
        for (const target of targets ?? []) {
          const to = byName.get(target.node);
          if (!to) continue;
          if (supplyPort) {
            // A placeholder gives no supply.
            if (from.placeholder || to.placeholder) continue;
            edges.push({
              id: `e${edges.length}`,
              from: from.graph.id,
              fromPort: "supply",
              to: to.graph.id,
              toPort: `supply:${supplyPort}`,
            });
            continue;
          }
          edges.push({
            id: `e${edges.length}`,
            from: from.graph.id,
            fromPort: from.mapped.out?.(outputIndex) ?? "out",
            to: to.graph.id,
            toPort: to.mapped.in?.(target.index) ?? "in",
          });
        }
      });
    }
  }

  return {
    name: workflow.name ?? null,
    graph: { schema: 1, nodes: [...byName.values()].map((item) => item.graph), edges },
    checks,
    placeholders,
  };
}
