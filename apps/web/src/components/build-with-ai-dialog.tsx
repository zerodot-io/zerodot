// SPDX-License-Identifier: AGPL-3.0-only
import {
  Button,
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  Input,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Textarea,
} from "@zerodot/ui";
import { useEffect, useState } from "react";
import { m } from "../lib/i18n";
import { createApiKeyFn, getMcpUrlFn } from "../server/api-key-fns";

const EXPIRY_DAYS = 90;

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <Button
      type="button"
      variant="outline"
      onClick={async () => {
        await navigator.clipboard.writeText(text);
        setCopied(true);
      }}
    >
      {copied ? m.common_copied() : m.common_copy()}
    </Button>
  );
}

function Snippet({ text }: { text: string }) {
  return (
    <div className="flex flex-col gap-2">
      <pre className="overflow-x-auto whitespace-pre-wrap break-all rounded-md bg-muted p-2 font-mono text-xs">
        {text}
      </pre>
      <div className="flex justify-end">
        <CopyButton text={text} />
      </div>
    </div>
  );
}

function clientConfig(url: string, key: string): string {
  return JSON.stringify(
    { mcpServers: { zerodot: { url, headers: { Authorization: `Bearer ${key}` } } } },
    null,
    2,
  );
}

/** Makes a key for an AI agent, shows how to connect it through MCP, and gives a starter prompt. */
export function BuildWithAiDialog({
  projectSlug,
  canCreateKey,
  workflowId,
  onClose,
  onCreated,
}: {
  projectSlug: string;
  canCreateKey: boolean;
  /** The workflow that the agent changes. Without it, the agent makes a new one. */
  workflowId?: string;
  onClose: () => void;
  onCreated?: () => void;
}) {
  const [key, setKey] = useState<string | null>(null);
  const [existingKey, setExistingKey] = useState("");
  const [url, setUrl] = useState<string | null>(null);
  const [prompt, setPrompt] = useState<string>(
    workflowId ? m.buildai_prompt_edit({ id: workflowId }) : m.buildai_prompt_new(),
  );
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  // The public base URL comes from the server. The address of the page is the fallback.
  useEffect(() => {
    let active = true;
    getMcpUrlFn({ data: { projectSlug } })
      .then((result) => active && setUrl(result.url))
      .catch(() => active && setUrl(`${window.location.origin}/mcp`));
    return () => {
      active = false;
    };
  }, [projectSlug]);

  async function onCreate() {
    setError(null);
    setPending(true);
    try {
      const result = await createApiKeyFn({
        data: {
          projectSlug,
          name: m.buildai_key_name(),
          role: "member",
          expiresInDays: EXPIRY_DAYS,
        },
      });
      setKey(result.key);
      onCreated?.();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : m.buildai_failed());
    } finally {
      setPending(false);
    }
  }

  const mcpUrl = url ?? "";
  const json = key ? clientConfig(mcpUrl, key) : "";

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle>{m.buildai_title()}</DialogTitle>
        </DialogHeader>
        {key === null ? (
          <div className="flex flex-col gap-4">
            <p>{m.buildai_intro()}</p>

            <div className="flex flex-col gap-2 rounded-md border bg-muted/40 p-3">
              <span className="font-medium text-foreground">{m.buildai_mcp_url_label()}</span>
              <Snippet text={mcpUrl || "…"} />
              <p className="text-sm text-muted-foreground">{m.buildai_mcp_connect_hint()}</p>
            </div>

            <p className="text-sm text-muted-foreground">{m.buildai_mcp_reuse_key()}</p>

            {canCreateKey ? (
              <>
                <p>{m.buildai_key_note()}</p>
                {error && (
                  <p role="alert" className="text-destructive">
                    {error}
                  </p>
                )}
                <div className="flex justify-end gap-2">
                  <Button type="button" variant="ghost" onClick={onClose}>
                    {m.common_cancel()}
                  </Button>
                  <Button type="button" disabled={pending || url === null} onClick={onCreate}>
                    {m.buildai_create_key()}
                  </Button>
                </div>

                <div className="flex flex-col gap-2 border-t pt-3">
                  <span className="font-medium text-foreground">
                    {m.buildai_use_existing_key()}
                  </span>
                  <div className="flex items-center gap-2">
                    <Input
                      type="password"
                      value={existingKey}
                      onChange={(event) => setExistingKey(event.target.value)}
                      placeholder={m.buildai_existing_key_placeholder()}
                      className="min-w-0 flex-1"
                    />
                    <Button
                      type="button"
                      variant="outline"
                      disabled={existingKey.trim().length === 0}
                      onClick={() => setKey(existingKey.trim())}
                    >
                      {m.buildai_use_key()}
                    </Button>
                  </div>
                </div>
              </>
            ) : (
              <>
                <p role="status">{m.buildai_admin_only()}</p>
                <div className="flex justify-end">
                  <Button type="button" onClick={onClose}>
                    {m.common_done()}
                  </Button>
                </div>
              </>
            )}
          </div>
        ) : (
          <div className="flex min-w-0 flex-col gap-4">
            <p>{m.buildai_key_once()}</p>
            <Tabs defaultValue="code">
              <TabsList>
                <TabsTrigger value="code">{m.buildai_client_code()}</TabsTrigger>
                <TabsTrigger value="cursor">{m.buildai_client_cursor()}</TabsTrigger>
                <TabsTrigger value="other">{m.buildai_client_other()}</TabsTrigger>
              </TabsList>
              <TabsContent value="code">
                <Snippet
                  text={`claude mcp add --transport http zerodot ${mcpUrl} --header "Authorization: Bearer ${key}"`}
                />
              </TabsContent>
              <TabsContent value="cursor">
                <p>{m.buildai_client_hint_cursor()}</p>
                <Snippet text={json} />
              </TabsContent>
              <TabsContent value="other">
                <p>{m.buildai_client_hint_other()}</p>
                <Snippet text={json} />
              </TabsContent>
            </Tabs>
            <div className="flex flex-col gap-2">
              <span className="font-medium text-foreground">{m.buildai_prompt_label()}</span>
              <Textarea
                value={prompt}
                rows={5}
                onChange={(event) => setPrompt(event.target.value)}
              />
              <div className="flex justify-end">
                <CopyButton text={prompt} />
              </div>
            </div>
            <div className="flex items-center justify-between">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  setKey(null);
                  setExistingKey("");
                }}
              >
                {m.buildai_use_another_key()}
              </Button>
              <Button type="button" onClick={onClose}>
                {m.common_done()}
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
