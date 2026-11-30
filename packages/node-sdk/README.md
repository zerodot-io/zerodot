# @zerodot/node-sdk

The contract for [zerodot](https://github.com/zerodot-io/zerodot) node packages: `defineNode`, the node and credential types, helpers for items, binary data and icons, and `SDK_VERSION`.

See [nodes](https://github.com/zerodot-io/nodes) for real packages.

## Install

```sh
npm install --save-peer @zerodot/node-sdk zod
```

Declare the contract versions that your package works with in its `package.json`. zerodot checks the range before it runs any package code.

```json
{ "zerodot": { "sdk": "^1.4" } }
```

## A node

```ts
import { defineNode } from "@zerodot/node-sdk";
import { z } from "zod";

export default defineNode({
  type: "acme.greet",
  label: "Greet",
  description: "Says hello to a person",
  category: "integration",
  icon: "UserIcon",
  config: z.object({ name: z.string().min(1) }),
  defaultConfig: { name: "" },
  ports: { in: ["in"], out: ["out"] },
  run: ({ config, input }) => ({
    port: "out",
    data: { message: `Hello ${config.name}`, input },
  }),
});
```

The config can hold expressions, for example `{{ $input.name }}`. zerodot resolves them before `run` gets the config.

## Nodes as agent tools

An AI Agent can use a node as a tool. Set `usableAsTool` to control this. If you do not set it, an `integration` node is a tool and other nodes are not. Trigger nodes, supply nodes and join nodes are never tools.

```ts
defineNode({ type: "acme.greet", usableAsTool: true /* ... */ });
```

In a tool node, `$fromAI(key, description?, type?, defaultValue?)` marks a value that the model gives. zerodot makes the input schema of the tool from these calls.

- The type is `string` (default), `number`, `boolean`, or `json` (a non-empty object or list). The case does not matter.
- A key has 1 to 64 letters, numbers, underscores, or hyphens. All calls with the same key must have the same description and type.
- With a default value, the key is optional: the default is used when the model leaves it out. The default is read as the type (`"true"` is `true` for a boolean).
- The arguments are text in `"`, `'`, or backtick quotes. They are not expressions.

```text
{{ $fromAI("name", "The name of the person") }}
{{ $fromAI("count", "How many times", "number", 1) }}
```

The model gets the output of `run`. Binary data is sent as its type, file name and size only.

Community packages (not `@zerodot/*`) are tools only when the server sets `ZERODOT_COMMUNITY_NODES_AS_TOOLS=true`.

## Supply nodes

A supply node gives a value (for example a chat model or a memory) to a supply port of another node. It has no ports and no step. Supply nodes and supply ports work only in official `@zerodot/*` packages.

```ts
import { defineSupplyNode } from "@zerodot/node-sdk";

export default defineSupplyNode({
  type: "acme.model",
  label: "Acme Chat Model",
  category: "integration",
  icon: "AiBrain01Icon",
  config: z.object({ model: z.string() }),
  defaultConfig: { model: "" },
  supplies: "ai.model",
  supply: ({ config, credential }) => createModel(config.model, credential),
});
```

A node that takes supplies declares `supplyPorts`, and `run` gets the values in `supplies`:

```ts
supplyPorts: [
  { name: "model", kind: "ai.model", label: "Chat Model", required: true },
  { name: "tools", kind: "ai.tool", label: "Tool", multiple: true },
],
```

`TOOL_KIND` (`"ai.tool"`) is the kind of a tool port. A tool port also takes normal nodes that can be tools.

From 1.5:

- A node that runs as a tool gets its `supplies` too, for each call.
- A supply node can declare `supplyPorts`. `supply` then gets the values in `supplies` (for example, a vector store tool with an embedding supply).
- The engine builds a supply value one time for the run when its config and credential use no `$input`, `$node`, or `$fromAI`, and the supply nodes under it do not either. Otherwise it builds the value for each run of the parent.
- A supply port can have `showWhen` and `hideWhen`, as a config field has. A hidden port gives no value and is not required. The rules read the saved config, before expressions resolve.
- When a supply value has a `close()` function, the engine calls it when the value is not used again: at the end of the run for a value it keeps, or when the parent is done. The last value built closes first. A close that fails or takes more than 5 seconds shows on the supply node and does not stop the run. Use this to keep one connection for the run.
- A value from the run cache writes its logs to the node that uses it now. When a node attempt that used cached values fails, the engine closes them and builds them again for the next use, so a retry gets a new connection.

### Supply modes

One node can be a step with some configs and a supply with others. For example, a vector store that inserts documents as a step and retrieves them as a supply. Use `defineNode` with `run`, `supply` and `supplyModes`:

```ts
defineNode({
  type: "acme.vectorStore",
  // ...
  ports: { in: ["in"], out: ["out"] },
  supplyModes: [
    { kind: "ai.vectorStore", showWhen: { mode: ["retrieve"] } },
    { kind: TOOL_KIND, showWhen: { mode: ["retrieveAsTool"] } },
  ],
  run: ({ config }) => insertOrGet(config),
  supply: ({ config, node }) =>
    config.mode === "retrieveAsTool" ? retrieveTool(toolName(node.name, new Set())) : vectorStore(),
});
```

- The first mode whose rules match the saved config gives the kind. The rules read the config before expressions resolve, so the mode field must be a plain value. `suppliesOf(definition, config)` gives the kind, or `undefined` for a step.
- In a supply mode, the node has no in or out ports, and it is not a tool node. In a mode that gives `TOOL_KIND`, `supply` returns the tool itself (a `NodeTool`: `spec` and `call`). `$fromAI` does not work in a supply mode.
- When the user adds the node on a supply port, the editor sets the values of the first `showWhen` condition of the mode for that kind. When the user changes the mode, the editor removes the connections that are not valid now.
- Do not set `supplies` together with `supplyModes`.

## Key-value store

From 1.6, `run` and `supply` get `kv`: a small store of text values for the workflow. All workers share it, and the keys stay when a worker restarts. A workflow cannot see the keys of another workflow. `kv` is not set, or is null, when the worker has none, so check it first.

```ts
supply: ({ config, kv }) => {
  if (!kv) return processMemory(config.sessionId);
  return {
    load: async () => (await kv.listRange(`chat:${config.sessionId}`, -10)).map(JSON.parse),
    save: (messages) => kv.listPush(`chat:${config.sessionId}`, [JSON.stringify(messages)]),
  };
},
```

- `get`, `set`, and `delete` work on one text value. `listPush`, `listRange`, and `listReplace` work on a list of text values. `listRange(key, start, stop)` counts as Redis `LRANGE`: -1 is the last item.
- Each write sets the time to live of the key again. `ttlSeconds` is at most `KV_MAX_TTL_SECONDS` (30 days), and that is the default. A list keeps at most `maxItems` items (`KV_MAX_LIST_ITEMS`, 1000), and the oldest go first.
- A key has at most `KV_MAX_KEY_LENGTH` (256) characters. A value or list item has at most `KV_MAX_VALUE_BYTES` (1 MiB).
- Community packages do not get `kv`.

## Options that load from a service

From 1.7, a field can load its options from a service while the user edits the node (for example the owners or pipelines of a CRM). Give the node `loadOptions`, and name a loader in the meta of the field:

```ts
import { defineNode, type LoadOptionsField } from "@zerodot/node-sdk";

defineNode({
  type: "acme.crm",
  // ...
  credentialTypes: ["acme.token"],
  config: z.object({
    pipelineId: z.string().meta({
      title: "Pipeline",
      loadOptions: "pipelines",
    } satisfies LoadOptionsField),
    stageId: z.string().meta({
      title: "Stage",
      loadOptions: "stages",
      dependsOn: ["pipelineId"],
    } satisfies LoadOptionsField),
    ownerIds: z
      .array(z.string())
      .optional()
      .meta({
        title: "Owners",
        loadOptions: "owners",
        searchable: true,
        urlPattern: "app\\.acme\\.com/owners/(\\d+)",
      } satisfies LoadOptionsField),
  }),
  loadOptions: {
    pipelines: async ({ credential, signal }) =>
      (await api(credential, "/pipelines", signal)).map((p) => ({
        label: p.name,
        value: p.id,
      })),
    stages: async ({ config, credential, signal }) =>
      (await api(credential, `/pipelines/${config.pipelineId}/stages`, signal)).map((s) => ({
        label: s.name,
        value: s.id,
      })),
    owners: async ({ credential, search, cursor, signal }) => {
      const page = await api(credential, `/owners?q=${search ?? ""}&after=${cursor ?? ""}`, signal);
      return {
        options: page.results.map((o) => ({
          label: o.name,
          value: o.id,
          description: o.email,
        })),
        nextCursor: page.next ?? null,
      };
    },
  },
  run: ({ config }) => updateDeal(config),
});
```

- A loader gets `{ config, path, credential, search?, cursor?, signal }` and returns a list of `{ label, value, description? }`, or one page: `{ options, nextCursor }`. `value` is a string or a number. At most `LOAD_OPTIONS_MAX` (1000) options of one call are kept.
- `config` is the config in the editor, as the user typed it. It can be partial, and it is not checked against the schema. Values that are expressions are left out.
- `credential` is the credential that the user chose on the node, as `run` gets it. OAuth2 tokens are fresh. The loader runs on the server, so the credential never goes to the browser. A loader that takes more than 20 seconds fails. The field shows the error, with credential values hidden.
- The field meta (`LoadOptionsField`) works on `z.string()`, `z.number()`, and `z.array()` of them. A list lets the user pick more than one.
  - `loadOptions`: the name of the loader.
  - `dependsOn`: config paths that the loader reads. The editor loads again when one changes, and does not load while one is empty or an expression. `"a.b"` starts at the top of the config. `".b"` starts next to the field, in the same object or list item.
  - `searchable`: the loader reads `search`, so the service searches. Without it, the editor searches in the loaded options.
  - `urlPattern`: a regular expression with one group. When the user pastes text that matches (for example the address of the item), the editor keeps the group (the ID).
- The user can always type a value or an expression instead. So old workflows that saved a typed ID still work, and `run` must accept any value.
- A field can be at any depth: in a `z.object()` field or in the items of a `z.array(z.object())` field. `ctx.path` tells where the field is, for example `["lineItems", 2, "productId"]`. Read a value next to it with `configValue(ctx.config, dependsOnPath(".storeId", ctx.path))`.
- The editor shows a `z.object()` field as a group of fields, and a `z.array(z.object())` field as a list of cards with an Add button. With `.meta({ ui: "collection" })` on the object, the user adds only the fields they need ("Add field").
- Call `loadOptionsProblems(definition)` in the tests of your package. It finds a field that names no loader, a `dependsOn` key that is not in the config, and a bad `urlPattern`.
- Community packages can use loaders too. They run in the process of the package.

## Option icons

An option of a select can show an icon. Both fields are optional. `iconUrl` (a data URL, see `fileIcon`) wins over `icon` (a Hugeicons name, for example `Globe02Icon`).

```ts
// A nested field (FieldSpec)
options: [{ value: "get", label: "Get", hint: "Read a row", icon: "Download01Icon" }];

// A select in the config schema, by value, like `hints`
z.enum(["get", "put"]).meta({
  icons: { get: { icon: "Download01Icon" }, put: { iconUrl } },
});
```

The type is `ItemIcon`: `{ icon?: string; iconUrl?: string }`.

## Versions

`SDK_VERSION` is the version of the contract. A minor version only adds. A major version can break a package. `satisfiesSdk(range)` tells if the contract fits a range.

| Contract | Adds                                                                            |
| -------- | ------------------------------------------------------------------------------- |
| 1.4      | Supply ports and supply nodes, nodes as agent tools (`usableAsTool`, `$fromAI`) |
| 1.5      | Supplies for tool runs and supply nodes, run cache, `close()`, port `showWhen`  |
| 1.6      | `kv`, a key-value store of the workflow for official packages                   |
| 1.7      | `loadOptions`: field options that load from a service in the editor             |

MIT license.
