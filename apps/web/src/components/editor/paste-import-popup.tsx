// SPDX-License-Identifier: AGPL-3.0-only

import { Cancel01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { Button, Spinner } from "@zerodot/ui";
import { useEffect, useState } from "react";
import { m } from "../../lib/i18n";
import { installNodePackageFn, nodeTypePackagesFn } from "../../server/fns";
import { NodeIcon } from "../node-icon";
import { CommunityInstallConfirm, refreshServerCatalog } from "../node-packages";

type Needed = Awaited<ReturnType<typeof nodeTypePackagesFn>>;
type NeededPackage = Needed["packages"][number];

/** What a paste of a workflow from another tool gave. */
export type PasteReport = {
  count: number;
  /** Nodes with a note to check them. */
  checks: number;
  /** Nodes that became No Operation nodes. */
  placeholders: number;
  /** Node types on the canvas that no installed package gives. */
  missing: string[];
};

const errorText = (error: unknown, fallback: string) =>
  error instanceof Error ? error.message : fallback;

/**
 * A small window over the canvas after a paste of a workflow from another tool. It tells what
 * needs a check, and lists the packages that give the missing node types, from the catalog and
 * the community registries. An instance admin installs them here.
 */
export function PasteImportPopup({
  report,
  onInstalled,
  onPlaceholders,
  onClose,
}: {
  report: PasteReport;
  /** A package is installed. The canvas reads the node types again. */
  onInstalled: () => void;
  /** Replace the missing nodes with No Operation nodes. */
  onPlaceholders: () => void;
  onClose: () => void;
}) {
  const [needed, setNeeded] = useState<Needed | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [installing, setInstalling] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<NeededPackage | null>(null);
  const missingKey = report.missing.join(",");

  useEffect(() => {
    if (missingKey === "") return;
    let stale = false;
    setLoadError(null);
    nodeTypePackagesFn({ data: { types: missingKey.split(",") } })
      .then((result) => !stale && setNeeded(result))
      .catch(
        (caught: unknown) => !stale && setLoadError(errorText(caught, m.paste_import_failed())),
      );
    return () => {
      stale = true;
    };
  }, [missingKey]);

  async function install(item: NeededPackage) {
    setInstalling(item.name);
    setError(null);
    try {
      await installNodePackageFn({
        data: item.registry
          ? {
              name: item.name,
              registry: item.registry.url,
              version: item.version,
              acceptRisk: true,
            }
          : { name: item.name },
      });
      await refreshServerCatalog();
      onInstalled();
    } catch (caught) {
      setError(errorText(caught, m.paste_import_install_failed()));
    } finally {
      setInstalling(null);
      setConfirm(null);
    }
  }

  const missing = new Set(report.missing);
  // A package whose types are all on the canvas now is installed.
  const packages = (needed?.packages ?? []).filter((item) =>
    item.types.some((type) => missing.has(type)),
  );
  const unknown = (needed?.unknown ?? []).filter((type) => missing.has(type));
  const canInstall = (item: NeededPackage) =>
    !!needed && item.compatible && (item.registry ? needed.canInstallCommunity : needed.canInstall);

  return (
    <section
      aria-label={m.paste_import_title({ count: report.count })}
      className="absolute bottom-4 left-14 z-10 max-md:bottom-20 flex w-80 max-w-[calc(100%-4.5rem)] flex-col gap-2 rounded-xl bg-popover p-3 pt-1 text-foreground shadow-elevation-xl ring-1 ring-foreground/10"
    >
      <header className="-mr-2 flex items-center justify-between gap-2">
        <h2 role="status" className="truncate font-medium">
          {m.paste_import_title({ count: report.count })}
        </h2>
        <Button variant="ghost" size="icon-xs" aria-label={m.ui_close()} onClick={onClose}>
          <HugeiconsIcon icon={Cancel01Icon} />
        </Button>
      </header>
      {report.checks > 0 && (
        <p className="text-pretty text-muted-foreground">
          {m.paste_import_checks({ count: report.checks })}
        </p>
      )}
      {report.placeholders > 0 && (
        <p className="text-pretty text-muted-foreground">
          {m.paste_import_placeholders({ count: report.placeholders })}
        </p>
      )}
      {report.missing.length > 0 && (
        <>
          <p className="text-pretty text-muted-foreground">
            {needed && !needed.canInstall ? m.paste_import_ask_admin() : m.paste_import_missing()}
          </p>
          {!needed && !loadError && (
            <p className="flex items-center gap-2 text-muted-foreground">
              <Spinner /> {m.paste_import_loading()}
            </p>
          )}
          {packages.length > 0 && (
            <ul className="flex flex-col">
              {packages.map((item) => (
                <li key={item.name} className="flex items-center gap-3 py-1.5">
                  <NodeIcon name={item.icon ?? "PackageIcon"} src={item.iconUrl ?? undefined} />
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate">{item.label}</span>
                    <span className="truncate text-muted-foreground">
                      {item.registry
                        ? item.verified
                          ? m.paste_import_verified({ name: item.registry.name })
                          : m.paste_import_community({ name: item.registry.name })
                        : item.name}
                    </span>
                  </span>
                  {installing === item.name ? (
                    <Spinner />
                  ) : canInstall(item) ? (
                    <Button
                      size="xs"
                      variant="outline"
                      disabled={installing !== null}
                      onClick={() => (item.registry ? setConfirm(item) : void install(item))}
                    >
                      {m.paste_import_install()}
                    </Button>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
          {unknown.length > 0 && (
            <p className="text-pretty text-muted-foreground">
              {m.paste_import_unknown({ types: unknown.join(", ") })}
            </p>
          )}
          {(loadError ?? needed?.catalogError) && (
            <p className="text-pretty text-muted-foreground">{loadError ?? needed?.catalogError}</p>
          )}
          {error && (
            <p role="alert" className="text-pretty text-destructive">
              {error}
            </p>
          )}
          <div className="flex justify-end">
            <Button
              size="xs"
              variant="ghost"
              disabled={installing !== null}
              onClick={onPlaceholders}
            >
              {m.paste_import_use_placeholders()}
            </Button>
          </div>
        </>
      )}
      {confirm?.registry && (
        <CommunityInstallConfirm
          item={{
            name: confirm.name,
            label: confirm.label,
            version: confirm.version,
            registry: confirm.registry,
            verified: confirm.verified,
          }}
          busy={installing === confirm.name}
          onCancel={() => setConfirm(null)}
          onConfirm={() => void install(confirm)}
        />
      )}
    </section>
  );
}
