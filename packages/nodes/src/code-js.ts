// SPDX-License-Identifier: AGPL-3.0-only
import { defineNode, SANDBOX_MAX_CODE_CHARS, SANDBOX_MAX_TIMEOUT_MS } from "@zerodot/engine";
import { z } from "zod";

const DEFAULT_CODE = `// Return the data for the next node. console.log shows in the run.
// You can read: $input, $trigger, $node["Name"].data, $vars (read only), $run.
// In "Run Once for Each Item" mode, $json is the current item.
return { ...$input };`;

export default defineNode({
  type: "code.js",
  label: "Code",
  description: "Run JavaScript to transform data",
  category: "code",
  icon: "SourceCodeIcon",
  config: z.object({
    // The body of an async function. Use `return`. The editor shows this field as code.
    code: z.string().min(1).max(SANDBOX_MAX_CODE_CHARS).meta({ ui: "code" }),
    timeoutMs: z.number().int().min(1).max(SANDBOX_MAX_TIMEOUT_MS).default(10_000),
    mode: z
      .enum(["runOnceForAll", "runOnceForEach"])
      .default("runOnceForAll")
      .meta({
        title: "Mode",
        labels: {
          runOnceForAll: "Run Once for All Items",
          runOnceForEach: "Run Once for Each Item",
        },
        hints: {
          runOnceForAll: "The code receives all items at once",
          runOnceForEach: "The code runs once per item. $json is the current item.",
        },
      }),
  }),
  defaultConfig: { code: DEFAULT_CODE, timeoutMs: 10_000, mode: "runOnceForAll" },
  // JavaScript is not an expression. `{{ }}` in code stays as it is.
  rawConfigKeys: ["code"],
  ports: { in: ["in"], out: ["out"] },
  subtitle: () => "JavaScript",
  async run({ config, input, scope, sandbox, signal, log }) {
    if (!sandbox) {
      throw new Error("Code cannot run here: the worker has no SANDBOX_URL");
    }
    // The run keeps `customData` for expressions. The sandbox gets plain data only.
    const execution = scope.$execution;
    const plainScope =
      typeof execution === "object" && execution !== null
        ? { ...scope, $execution: { ...execution, customData: undefined } }
        : scope;
    if (config.mode === "runOnceForEach") {
      // The engine gives the node the whole input, so the split happens here:
      // the code runs once per item with $json as the current item.
      const items = Array.isArray(input)
        ? input
        : input === null || input === undefined
          ? []
          : [input];
      const results: unknown[] = [];
      for (const [index, item] of items.entries()) {
        const perItemScope = { ...plainScope, $json: item, $itemIndex: index };
        const result = await sandbox.run(
          { code: config.code, scope: perItemScope, timeoutMs: config.timeoutMs },
          signal,
          log,
        );
        results.push(result ?? null);
      }
      return { port: "out", data: results };
    }
    const result = await sandbox.run(
      { code: config.code, scope: plainScope, timeoutMs: config.timeoutMs },
      signal,
      log,
    );
    return { port: "out", data: result ?? null };
  },
});
