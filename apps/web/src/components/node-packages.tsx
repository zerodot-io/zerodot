// SPDX-License-Identifier: AGPL-3.0-only

import { Alert02Icon, PackageAddIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Input,
  Spinner,
  Tooltip,
  toast,
} from "@zerodot/ui";
import { useEffect, useId, useState } from "react";
import { addServerCatalog } from "../lib/flow";
import { m } from "../lib/i18n";
import { getAvailableNodePackagesFn, getExtraCatalogFn, installNodePackageFn } from "../server/fns";
import { ConfirmDialog } from "./confirm-dialog";
import { NodeIcon } from "./node-icon";

/** A small warning icon. The tooltip tells what is wrong and what to do. */
export function Warning({
  label,
  tone = "warning",
}: {
  label: string;
  tone?: "warning" | "error";
}) {
  return (
    <Tooltip label={label}>
      <span
        // biome-ignore lint/a11y/noNoninteractiveTabindex: a keyboard user must reach the tooltip.
        tabIndex={0}
        className={`inline-flex rounded-sm ${tone === "error" ? "text-destructive" : "text-amber-600"}`}
      >
        <HugeiconsIcon icon={Alert02Icon} className="size-4" />
      </span>
    </Tooltip>
  );
}

export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : m.common_error_generic();
}

/**
 * Asks the server for the nodes and credential types that packages added, and adds them to the
 * editor. Call it after an install, so a new node shows without a page reload.
 */
export async function refreshServerCatalog(): Promise<void> {
  addServerCatalog(await getExtraCatalogFn());
}

/** What a person must know before they install: the code runs on the server. */
function InstallConfirm({
  item,
  busy,
  onCancel,
  onConfirm,
}: {
  item: { name: string; label: string; version: string | null };
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <ConfirmDialog
      title={m.nodes_install_title({ name: item.label })}
      description={m.nodes_install_text({
        name: item.version ? `${item.name} ${item.version}` : item.name,
      })}
      action={busy ? m.nodes_installing() : m.nodes_install()}
      busy={busy}
      onCancel={onCancel}
      onConfirm={onConfirm}
    />
  );
}

/** What a community package can do on this server. Shown before each step that adds such code. */
export function RiskWarning({
  title,
  lead,
  verified = false,
}: {
  title: string;
  lead: string;
  /** The zerodot team reviewed the source of this version. */
  verified?: boolean;
}) {
  return (
    <div role="alert" className="flex flex-col gap-2 rounded-lg bg-destructive/10 p-3">
      <p className="font-medium text-destructive">{title}</p>
      <p className="text-pretty">{lead}</p>
      <ul className="flex list-disc flex-col gap-1 pl-5 text-pretty">
        <li>{verified ? m.nodes_team_checked() : m.nodes_not_checked()}</li>
        <li>
          The code runs on your server, in its own process. It cannot read the secret keys, the
          database, or the files of zerodot.
        </li>
        <li>
          It gets the credentials and the data that your workflows give to its nodes. It can send
          them to any server on the internet.
        </li>
        <li>
          It can use the internet. zerodot stops it from reaching addresses inside the network of
          your server.
        </li>
        <li>{m.nodes_runs_on_install()}</li>
      </ul>
      <p className="text-pretty font-medium">
        Continue only when you know and trust the author. If you are not sure, stop.
      </p>
    </div>
  );
}

/** A box that the admin must tick to accept the risk. */
export function AcceptRisk({
  checked,
  disabled,
  onChange,
  children,
}: {
  checked: boolean;
  disabled: boolean;
  onChange: (checked: boolean) => void;
  children: React.ReactNode;
}) {
  return (
    <label className="flex items-start gap-2 text-pretty">
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
        className="mt-1 size-4 shrink-0 accent-destructive"
      />
      <span>{children}</span>
    </label>
  );
}

export type CommunityItem = {
  name: string;
  label: string;
  version: string;
  registry: { name: string; url: string };
  verified: boolean;
};

type CommunityProps = {
  item: CommunityItem;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
};

/** The package and the registry that it comes from. */
export function CommunitySource({ item }: { item: CommunityItem }) {
  return (
    <>
      <span className="font-mono">
        {item.name}@{item.version}
      </span>{" "}
      from the registry {item.registry.name} (
      <span className="break-all font-mono">{item.registry.url}</span>).
    </>
  );
}

/**
 * The risk of a community package. The admin ticks a box and types the package name,
 * so the install cannot happen by one fast click.
 */
export function CommunityInstallForm({
  item,
  busy,
  onCancel,
  onConfirm,
  centered = false,
}: CommunityProps & { centered?: boolean }) {
  const [accepted, setAccepted] = useState(false);
  const [typed, setTyped] = useState("");
  const typedId = useId();
  const ready = accepted && typed.trim() === item.name;
  return (
    <>
      <RiskWarning
        title={item.verified ? m.nodes_verified_not_zerodot() : m.nodes_zerodot_did_not_check()}
        lead={m.nodes_community_package_warning()}
        verified={item.verified}
      />
      <AcceptRisk checked={accepted} disabled={busy} onChange={setAccepted}>
        I know who wrote this package, I trust them, and I accept the risk for this instance.
      </AcceptRisk>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={typedId}>
          Type <span className="font-mono">{item.name}</span> to continue
        </label>
        <Input
          id={typedId}
          value={typed}
          disabled={busy}
          autoComplete="off"
          spellCheck={false}
          onChange={(event) => setTyped(event.target.value)}
        />
      </div>
      <div className={centered ? "flex justify-center gap-2 pt-2" : "flex justify-end gap-2"}>
        <Button type="button" variant="outline" disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
        <Button type="button" variant="destructive" disabled={busy || !ready} onClick={onConfirm}>
          {busy ? <Spinner /> : <HugeiconsIcon icon={PackageAddIcon} />}
          {busy ? m.nodes_installing() : m.nodes_install_anyway()}
        </Button>
      </div>
    </>
  );
}

/** Asks before a community package is installed. */
export function CommunityInstallConfirm(props: CommunityProps) {
  const { item, busy, onCancel } = props;
  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onCancel()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Install community package {item.label}?</DialogTitle>
          <DialogDescription>
            <CommunitySource item={item} />
          </DialogDescription>
        </DialogHeader>
        <CommunityInstallForm {...props} />
      </DialogContent>
    </Dialog>
  );
}

/** Numbers of a version, to tell an update from a downgrade. Plain numbers only. */
const parts = (version: string): number[] => version.split(".").map((n) => Number.parseInt(n, 10));

/** True when `latest` is a higher version than `installed`. Plain numbers only. */
export function isNewer(latest: string | null, installed: string | null): boolean {
  if (!latest || !installed) return false;
  const a = parts(latest);
  const b = parts(installed);
  for (let i = 0; i < 3; i++) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    if (Number.isNaN(x) || Number.isNaN(y)) return false;
    if (x !== y) return x > y;
  }
  return false;
}

type Available = Awaited<ReturnType<typeof getAvailableNodePackagesFn>>;

const matches = (item: Available["packages"][number], query: string): boolean =>
  `${item.label} ${item.name} ${item.description} ${item.nodes
    .map((node) => `${node.label} ${node.description ?? ""} ${node.type}`)
    .join(" ")}`
    .toLowerCase()
    .includes(query);

/**
 * Packages that are not installed, in the Add node list. A search narrows the list.
 * An instance admin can install one here. Others see who to ask.
 */
export function AvailableNodePackages({
  query,
  onInstalled,
  showEmpty = false,
}: {
  query: string;
  onInstalled: () => void;
  /** Say m.nodes_no_nodes_found() when this list has no match too. The caller has no node match. */
  showEmpty?: boolean;
}) {
  const [available, setAvailable] = useState<Available | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<Available["packages"][number] | null>(null);

  useEffect(() => {
    getAvailableNodePackagesFn().then(setAvailable, () => setAvailable(null));
  }, []);

  async function install(item: Available["packages"][number]) {
    setBusy(item.name);
    try {
      await installNodePackageFn({ data: { name: item.name } });
      await refreshServerCatalog();
      setAvailable((current) =>
        current
          ? { ...current, packages: current.packages.filter((p) => p.name !== item.name) }
          : current,
      );
      toast.success(m.nodes_installed_done({ name: item.label }));
      onInstalled();
    } catch (error) {
      toast.error(errorText(error));
    } finally {
      setBusy(null);
      setConfirm(null);
    }
  }

  const text = query.trim().toLowerCase();
  if (!available) return null;
  const found = available.packages.filter((item) => matches(item, text));
  if (found.length === 0) {
    return showEmpty ? (
      <p className="px-2 text-muted-foreground">{m.nodes_no_nodes_found()}</p>
    ) : null;
  }
  return (
    <div className="flex flex-col">
      <span className="px-2 py-1.5 font-medium">Not installed ({found.length})</span>
      {found.map((item) => (
        <div key={item.name} className="flex items-center gap-3 rounded-lg px-2 py-2">
          <NodeIcon name={item.icon ?? "PackageIcon"} src={item.iconUrl ?? undefined} />
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="flex items-center gap-1.5">
              {item.label}
              {item.incompatible && <Warning label={item.incompatible} />}
            </span>
            <span className="text-muted-foreground">{item.summary || item.description}</span>
          </span>
          {available.canInstall ? (
            <Button disabled={busy !== null || !item.compatible} onClick={() => setConfirm(item)}>
              <HugeiconsIcon icon={PackageAddIcon} />
              {busy === item.name ? m.nodes_installing() : m.nodes_install()}
            </Button>
          ) : (
            item.compatible && <span className="text-muted-foreground">{m.nodes_ask_admin()}</span>
          )}
        </div>
      ))}
      {confirm && (
        <InstallConfirm
          item={{ name: confirm.name, label: confirm.label, version: confirm.version }}
          busy={busy === confirm.name}
          onCancel={() => setConfirm(null)}
          onConfirm={() => void install(confirm)}
        />
      )}
    </div>
  );
}
