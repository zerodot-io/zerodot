// SPDX-License-Identifier: AGPL-3.0-only
import { ArrowRight01Icon, Copy01Icon, Tick02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { Badge, Button } from "@zerodot/ui";
import { isValidElement, type ReactNode, useMemo, useState } from "react";
import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { m } from "../lib/i18n";

function extractCodeText(children: ReactNode): { code: string; lang: string | null } {
  if (isValidElement<{ className?: string; children?: ReactNode }>(children)) {
    const className = children.props.className ?? "";
    const match = /language-([\w-]+)/.exec(className);
    const raw = children.props.children;
    const text = Array.isArray(raw) ? raw.join("") : typeof raw === "string" ? raw : "";
    return { code: text.replace(/\n$/, ""), lang: match?.[1] ?? null };
  }
  return { code: typeof children === "string" ? children.replace(/\n$/, "") : "", lang: null };
}

function CodeBlock({ children }: { children: ReactNode }) {
  const [copied, setCopied] = useState(false);
  const { code, lang } = extractCodeText(children);

  return (
    <div className="my-2 overflow-hidden rounded-lg border bg-muted/50">
      <div className="flex items-center justify-between border-b bg-muted/40 px-2.5 py-1 text-[11px] text-muted-foreground">
        <span className="font-mono">{lang ?? "code"}</span>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          className="h-5 gap-1 px-1.5 text-[11px] transition-transform duration-150 ease-out active:scale-[0.97]"
          onClick={async () => {
            await navigator.clipboard.writeText(code);
            setCopied(true);
            setTimeout(() => setCopied(false), 1800);
          }}
        >
          <HugeiconsIcon icon={copied ? Tick02Icon : Copy01Icon} className="size-3" />
          {copied ? m.common_copied() : m.common_copy()}
        </Button>
      </div>
      <pre className="overflow-x-auto p-2.5 font-mono text-xs leading-relaxed text-foreground">
        {children}
      </pre>
    </div>
  );
}

const markdownComponents: Components = {
  h1: ({ children }) => (
    <h1 className="pt-1.5 text-base font-semibold text-foreground">{children}</h1>
  ),
  h2: ({ children }) => (
    <h2 className="pt-1.5 text-sm font-semibold text-foreground">{children}</h2>
  ),
  h3: ({ children }) => <h3 className="pt-1 text-sm font-semibold text-foreground">{children}</h3>,
  h4: ({ children }) => <h4 className="pt-1 text-xs font-semibold text-foreground">{children}</h4>,
  p: ({ children }) => <p className="text-pretty leading-relaxed">{children}</p>,
  ul: ({ children }) => (
    <ul className="list-disc space-y-1 pl-4 marker:text-muted-foreground">{children}</ul>
  ),
  ol: ({ children }) => (
    <ol className="list-decimal space-y-1 pl-4 marker:text-muted-foreground">{children}</ol>
  ),
  li: ({ children }) => <li className="leading-relaxed">{children}</li>,
  blockquote: ({ children }) => (
    <blockquote className="border-l-2 border-border pl-3 text-muted-foreground">
      {children}
    </blockquote>
  ),
  hr: () => <hr className="my-2 border-border" />,
  a: ({ href, children }) => {
    const isInstallLink = typeof href === "string" && /\/system\/nodes\?install=/.test(href);
    const isCredentialLink = typeof href === "string" && /\/credentials\?new=/.test(href);
    if (isInstallLink || isCredentialLink) {
      return (
        <Badge
          size="sm"
          variant="secondary"
          className="my-1 cursor-pointer gap-1 rounded-full transition-colors hover:bg-muted active:scale-[0.97]"
          render={<a href={href} target="_blank" rel="noopener noreferrer" />}
        >
          {isInstallLink ? m.common_install() : m.credentials_new()}
          <HugeiconsIcon icon={ArrowRight01Icon} className="size-2.5" />
        </Badge>
      );
    }
    return (
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        className="font-medium text-primary underline underline-offset-4 hover:opacity-80"
      >
        {children}
      </a>
    );
  },
  pre: ({ children }) => <CodeBlock>{children}</CodeBlock>,
  code: ({ className, children }) => {
    const isBlock = Boolean(className?.includes("language-"));
    if (isBlock) {
      return <code className="font-mono text-xs">{children}</code>;
    }
    return (
      <code className="rounded bg-muted px-1 py-0.5 font-mono text-[0.85em] text-foreground">
        {children}
      </code>
    );
  },
  table: ({ children }) => (
    <div className="my-2 overflow-x-auto rounded-lg border">
      <table className="w-full border-collapse text-left text-xs">{children}</table>
    </div>
  ),
  thead: ({ children }) => <thead className="border-b bg-muted/40">{children}</thead>,
  tr: ({ children }) => <tr className="border-b last:border-b-0">{children}</tr>,
  th: ({ children }) => <th className="px-2.5 py-1.5 font-semibold text-foreground">{children}</th>,
  td: ({ children }) => <td className="px-2.5 py-1.5 text-muted-foreground">{children}</td>,
};

/** Renders CommonMark + GFM markdown safely as React elements for AI chat responses. */
export function MarkdownContent({ source }: { source: string }) {
  const plugins = useMemo(() => [remarkGfm], []);
  return (
    <div className="space-y-2 text-sm text-foreground">
      <Markdown remarkPlugins={plugins} components={markdownComponents}>
        {source}
      </Markdown>
    </div>
  );
}
