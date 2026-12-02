// SPDX-License-Identifier: AGPL-3.0-only

import { FileScriptIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  type CurlAuth,
  type CurlErrorCode,
  type CurlRequest,
  credentialFromAuth,
  parseCurl,
} from "@zerodot/nodes";
import {
  Button,
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  Field,
  FieldDescription,
  FieldLabel,
  Textarea,
} from "@zerodot/ui";
import { type FormEvent, useState } from "react";
import { m } from "../../lib/i18n";
import { CredentialDialog, type SavedCredential } from "../credential-dialog";

type Config = Record<string, unknown>;

function errorText(code: CurlErrorCode, detail: string | undefined): string {
  switch (code) {
    case "empty":
      return m.curl_error_empty();
    case "not_curl":
      return m.curl_error_not_curl();
    case "unclosed_quote":
      return m.curl_error_unclosed_quote();
    case "no_url":
      return m.curl_error_no_url();
    case "bad_url":
      return m.curl_error_bad_url({ url: detail ?? "" });
    case "bad_method":
      return m.curl_error_bad_method({ method: detail ?? "" });
  }
}

function authLabel(auth: CurlAuth): string {
  switch (auth.kind) {
    case "bearer":
      return m.curl_auth_bearer();
    case "basic":
      return m.curl_auth_basic();
    case "header":
      return m.curl_auth_header();
  }
}

/** The new config. It replaces the request fields. A secret never goes in it. */
export function applyCurl(config: Config, request: CurlRequest): Config {
  const hasQuery = Object.keys(request.query).length > 0;
  const hasHeaders = Object.keys(request.headers).length > 0;
  const hasBody = request.body !== undefined;
  return {
    ...config,
    method: request.method,
    url: request.url,
    sendQuery: hasQuery,
    query: hasQuery ? request.query : undefined,
    sendHeaders: hasHeaders,
    headers: hasHeaders ? request.headers : undefined,
    sendBody: hasBody,
    contentType: "json",
    ...(hasBody ? { body: request.body } : {}),
  };
}

/** Opens the import dialog. It sits in the tab row, beside Parameters and Settings. */
export function CurlImportButton({ onClick }: { onClick: () => void }) {
  return (
    <Button
      size="sm"
      variant="ghost"
      className="ml-auto text-muted-foreground transition-transform duration-150 ease-out active:scale-[0.97]"
      onClick={onClick}
    >
      <HugeiconsIcon icon={FileScriptIcon} />
      {m.curl_import_button()}
    </Button>
  );
}

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectSlug: string;
  onConfig: (update: (config: Config) => Config) => void;
  onCredential: (id: string) => void;
  onCredentialCreated: (credential: SavedCredential) => void;
};

/** Import cURL for the HTTP Request node. */
export function CurlImport({
  open,
  onOpenChange: setOpen,
  projectSlug,
  onConfig,
  onCredential,
  onCredentialCreated,
}: Props) {
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [auth, setAuth] = useState<CurlAuth | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [creating, setCreating] = useState(false);
  // The dialog stays open after the first save. The notice goes when the dialog closes.
  const [saved, setSaved] = useState(false);

  function submit(event: FormEvent) {
    event.preventDefault();
    const result = parseCurl(text);
    if (!result.ok) {
      setError(errorText(result.error.code, result.error.detail));
      return;
    }
    const { request } = result;
    onConfig((config) => applyCurl(config, request));
    setAuth(request.auth);
    setWarnings(request.warnings.map(() => m.curl_warning_form_as_json()));
    setText("");
    setError(null);
    setOpen(false);
  }

  const credential = auth ? credentialFromAuth(auth) : null;

  // An old error must not show when the dialog opens again.
  function close() {
    setError(null);
    setOpen(false);
  }

  return (
    <>
      {(auth || warnings.length > 0) && (
        <div
          role="status"
          className="flex flex-col gap-2 rounded-md border bg-muted/40 p-3 text-muted-foreground"
        >
          {warnings.map((warning) => (
            <p key={warning}>{warning}</p>
          ))}
          {auth && <p>{m.curl_auth_notice({ kind: authLabel(auth) })}</p>}
          <div className="flex gap-2">
            {auth && (
              <Button size="sm" onClick={() => setCreating(true)}>
                {m.curl_auth_create()}
              </Button>
            )}
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setAuth(null);
                setWarnings([]);
              }}
            >
              {m.common_dismiss()}
            </Button>
          </div>
        </div>
      )}
      <Dialog open={open} onOpenChange={(next) => (next ? setOpen(true) : close())}>
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle>{m.curl_import_title()}</DialogTitle>
          </DialogHeader>
          <form onSubmit={submit} className="flex flex-col gap-3">
            <Field>
              <FieldLabel htmlFor="curl-text">{m.curl_import_label()}</FieldLabel>
              <Textarea
                id="curl-text"
                rows={8}
                spellCheck={false}
                autoFocus
                className="font-mono"
                placeholder="curl https://api.example.com/items -H 'Accept: application/json'"
                value={text}
                onChange={(event) => setText(event.target.value)}
              />
              <FieldDescription>{m.curl_import_hint()}</FieldDescription>
            </Field>
            {error && (
              <p role="alert" className="text-destructive">
                {error}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" onClick={close}>
                {m.common_cancel()}
              </Button>
              <Button type="submit">{m.curl_import_submit()}</Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
      {creating && credential && (
        <CredentialDialog
          projectSlug={projectSlug}
          open
          allowedTypes={[credential.type]}
          initialFields={credential.fields}
          onOpenChange={(next) => {
            if (next) return;
            setCreating(false);
            if (saved) setAuth(null);
            setSaved(false);
          }}
          onSaved={(credentialSaved) => {
            onCredentialCreated(credentialSaved);
            onCredential(credentialSaved.id);
            setSaved(true);
          }}
        />
      )}
    </>
  );
}
