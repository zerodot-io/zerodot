// SPDX-License-Identifier: AGPL-3.0-only
import { Alert02Icon, RefreshIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  Button,
  cn,
  Field,
  FieldLabel,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Spinner,
} from "@zerodot/ui";
import { useEffect, useRef, useState } from "react";
import { m } from "../lib/i18n";
import type { Json } from "../lib/json";
import { listMcpToolsFn } from "../server/settings-fns";
import { ExpressionInput } from "./expression-input";
import { SchemaForm } from "./schema-form";
import { FieldsEditor } from "./visual-fields";

type Tool = { name: string; description: string; inputSchema: Json };

type Props = {
  projectSlug: string;
  credentialId: string | null;
  config: Record<string, unknown>;
  onChange: (config: Record<string, unknown>) => void;
};

/**
 * Tool picker and argument form of the MCP Call Tool node. The tools come from the server
 * (the URL and the credential). The argument form comes from the JSON Schema of the tool.
 * The server may be down, so a tool name can also be typed.
 */
export function McpToolFields({ projectSlug, credentialId, config, onChange }: Props) {
  const [tools, setTools] = useState<Tool[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const url = typeof config.url === "string" ? config.url : "";
  const tool = typeof config.tool === "string" ? config.tool : "";
  const args =
    typeof config.arguments === "object" && config.arguments !== null
      ? (config.arguments as Record<string, unknown>)
      : {};
  const selected = tools?.find((t) => t.name === tool);
  const canLoad = url.startsWith("http") && !url.includes("{{");

  const latest = useRef(0);

  async function load() {
    const id = ++latest.current;
    setError(null);
    setLoading(true);
    try {
      const next = (await listMcpToolsFn({ data: { projectSlug, url, credentialId } })) as Tool[];
      if (id === latest.current) setTools(next);
    } catch (caught) {
      if (id === latest.current) {
        setError(caught instanceof Error ? caught.message : m.mcp_could_not_load_tools());
      }
    } finally {
      if (id === latest.current) setLoading(false);
    }
  }

  // Load on open, and again (after a short wait) when the URL or the credential changes.
  // biome-ignore lint/correctness/useExhaustiveDependencies: load reads these same values
  useEffect(() => {
    if (!canLoad) return;
    const timer = setTimeout(() => void load(), 400);
    return () => clearTimeout(timer);
  }, [canLoad, url, credentialId, projectSlug]);

  return (
    <div className="flex flex-col gap-4">
      <Field>
        <FieldLabel htmlFor="mcp-tool">{m.mcp_tool()}</FieldLabel>
        <div className="flex items-center gap-2">
          {tools ? (
            <Select
              value={tool}
              items={tools.map((t) => ({ value: t.name, label: t.name }))}
              onValueChange={(value) =>
                value && onChange({ ...config, tool: value, arguments: {} })
              }
            >
              <SelectTrigger id="mcp-tool" className="min-w-0 flex-1">
                <SelectValue placeholder={m.mcp_pick_tool()} />
              </SelectTrigger>
              <SelectContent>
                {tools.map((t) => (
                  <SelectItem key={t.name} value={t.name}>
                    {t.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : (
            <ExpressionInput
              id="mcp-tool"
              value={tool}
              onChange={(next) => onChange({ ...config, tool: next })}
              className="min-w-0 flex-1"
            />
          )}
          <Button
            type="button"
            variant="outline"
            size="icon"
            aria-label={m.mcp_load_tools()}
            disabled={!canLoad || loading}
            onClick={() => void load()}
            className={cn(loading && "pointer-events-none")}
          >
            {loading ? (
              <Spinner className="size-4" />
            ) : (
              <HugeiconsIcon icon={RefreshIcon} className="size-4" />
            )}
          </Button>
        </div>
        {selected?.description && (
          <p className="text-pretty text-sm text-muted-foreground">{selected.description}</p>
        )}
        {error && (
          <p
            role="alert"
            aria-live="assertive"
            className="flex items-start gap-2 text-sm text-destructive"
          >
            <HugeiconsIcon icon={Alert02Icon} className="mt-0.5 size-4 shrink-0" />
            <span>{error}</span>
          </p>
        )}
      </Field>

      <div className="flex flex-col gap-3 border-t pt-4">
        <Field>
          <FieldLabel>{m.mcp_arguments()}</FieldLabel>
          {selected ? (
            <SchemaForm
              schema={selected.inputSchema}
              value={args}
              onChange={(next) => onChange({ ...config, arguments: next })}
            />
          ) : (
            <FieldsEditor
              value={args}
              onChange={(next) => onChange({ ...config, arguments: next })}
            />
          )}
        </Field>
      </div>
    </div>
  );
}
