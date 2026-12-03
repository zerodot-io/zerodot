// SPDX-License-Identifier: AGPL-3.0-only

import { PackageAddIcon, PackageRemoveIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  Button,
  cn,
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Spinner,
  toast,
} from "@zerodot/ui";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { m } from "../../lib/i18n";
import {
  addNodeRegistryFn,
  getNodePackageVersionsFn,
  installNodePackageFn,
  removeNodeRegistryFn,
  uninstallNodePackageFn,
  updateNodePackageFn,
} from "../../server/fns";
import {
  AcceptRisk,
  CommunityInstallForm,
  CommunitySource,
  errorText,
  isNewer,
  RiskWarning,
} from "../node-packages";
import { MORPH_NAME } from "./morph";
import { Glyph, Status } from "./parts";
import { hasUpdate, type NodesPageModel, type PackageView, type Panel } from "./use-nodes-page";

/**
 * The one surface of the Nodes page: a dialog, and on a phone a bottom sheet. Details,
 * questions, and forms all show here, so a person never moves between two surfaces.
 */
export function PackageDialog({ model }: { model: NodesPageModel }) {
  const { panel, busy, overview, morphed } = model;
  // Keeps the content in place while the dialog fades out.
  const last = useRef<Panel | null>(null);
  if (panel) last.current = panel;
  // A morph needs the dialog gone at once: the card takes its place.
  const shown = panel ?? (morphed ? null : last.current);
  if (!shown || !overview) return null;

  let content: ReactNode;
  if (shown.kind === "add-registry") {
    content = <AddRegistry model={model} />;
  } else if (shown.kind === "remove-registry") {
    content = <RemoveRegistry model={model} registry={shown.registry} />;
  } else {
    const item = overview.packages.find((entry) => entry.name === shown.name);
    if (!item) return null;
    content = <PackagePanel key={item.name} model={model} item={item} step={shown.step} />;
  }

  return (
    <Dialog open={panel !== null} onOpenChange={(open) => !open && !busy && model.close()}>
      <DialogContent
        className={cn(
          "flex flex-col gap-0 overflow-hidden p-0 text-foreground",
          // The desktop dialog only. On a phone these classes go to a box inside the bottom sheet.
          "md:max-h-[85svh] md:max-w-lg md:shadow-2xl! md:ring-1 md:ring-foreground/10",
          // The view transition moves the dialog, so its own animation must not run.
          morphed && "duration-0 data-open:animate-none data-closed:animate-none",
        )}
        style={morphed ? { viewTransitionName: MORPH_NAME } : undefined}
      >
        {/* app.css blurs the page behind a surface that holds this mark. */}
        <span data-blur-backdrop hidden />
        {content}
      </DialogContent>
    </Dialog>
  );
}

function Header({ children }: { children: ReactNode }) {
  return (
    <DialogHeader className="shrink-0 items-center px-12 pt-8 pb-1 text-center max-md:pt-4">
      {children}
    </DialogHeader>
  );
}

function Title({ children }: { children: ReactNode }) {
  return <DialogTitle className="pr-0 font-semibold text-lg">{children}</DialogTitle>;
}

/** The body of one step. A new step comes in with a short move, so the change is clear. */
function Step({ children, enter = false }: { children: ReactNode; enter?: boolean }) {
  return (
    <div
      className={cn(
        "flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-6 pt-4 pb-6",
        enter &&
          "transition-[opacity,translate] duration-200 ease-[cubic-bezier(0.23,1,0.32,1)] starting:translate-x-2 starting:opacity-0 motion-reduce:starting:translate-x-0",
      )}
    >
      {children}
    </div>
  );
}

function Buttons({ children }: { children: ReactNode }) {
  return <div className="flex justify-center gap-2 pt-2 *:min-w-28">{children}</div>;
}

function PackagePanel({
  model,
  item,
  step: asked,
}: {
  model: NodesPageModel;
  item: PackageView;
  step: Extract<Panel, { kind: "package" }>["step"];
}) {
  // A step that does not fit the package, for example Remove after it is gone, shows the details.
  const fits = asked === "detail" || (asked === "install") === (item.version === null);
  const step = fits && model.canChange(item) ? asked : "detail";
  // The first step comes in with the dialog. Only a later step moves by itself.
  const [moved, setMoved] = useState(false);
  const go = (next: typeof asked) => {
    setMoved(true);
    model.setPanel({ kind: "package", name: item.name, step: next });
  };
  const back = () => go("detail");
  const detail: Panel = { kind: "package", name: item.name, step: "detail" };

  return (
    <>
      <Header>
        <Glyph item={item} large />
        <div className="flex flex-col items-center">
          <Title>{item.label}</Title>
          <span className="break-all font-mono text-muted-foreground text-xs">{item.name}</span>
        </div>
        {(item.version !== null || item.error || item.incompatible) && <Status item={item} />}
        {step === "detail" && (
          <>
            <p className="text-pretty text-muted-foreground">{item.description || item.summary}</p>
            <Actions model={model} item={item} go={go} />
          </>
        )}
      </Header>
      <Step key={step} enter={moved}>
        {step === "detail" && <Detail item={item} />}
        {step === "install" && <Install model={model} item={item} back={back} detail={detail} />}
        {step === "version" && item.version !== null && (
          <Version model={model} item={item} installed={item.version} back={back} detail={detail} />
        )}
        {step === "remove" && (
          <>
            <h3 className="text-center font-medium">
              {m.nodes_remove_title({ name: item.label })}
            </h3>
            <p className="text-center text-pretty">{m.nodes_remove_text({ name: item.name })}</p>
            <Buttons>
              <Button autoFocus variant="outline" disabled={model.busy} onClick={back}>
                {m.nodes_keep()}
              </Button>
              <Button
                variant="destructive"
                disabled={model.busy}
                onClick={() =>
                  void model.run(
                    () => uninstallNodePackageFn({ data: { name: item.name } }),
                    m.nodes_removed_done({ name: item.label }),
                    detail,
                  )
                }
              >
                {model.busy ? <Spinner /> : <HugeiconsIcon icon={PackageRemoveIcon} />}
                {model.busy ? m.nodes_removing() : m.nodes_remove()}
              </Button>
            </Buttons>
          </>
        )}
      </Step>
    </>
  );
}

function Actions({
  model,
  item,
  go,
}: {
  model: NodesPageModel;
  item: PackageView;
  go: (step: "install" | "version" | "remove") => void;
}) {
  if (!model.canChange(item) || item.source === "env") return null;
  if (item.version === null) {
    return (
      <Button
        disabled={!item.compatible || (item.registry !== null && !item.latest)}
        onClick={() => go("install")}
      >
        <HugeiconsIcon icon={PackageAddIcon} />
        {m.nodes_install()}
      </Button>
    );
  }
  return (
    <div className="flex flex-wrap justify-center gap-2">
      <Button variant={hasUpdate(item) ? "default" : "outline"} onClick={() => go("version")}>
        {hasUpdate(item) ? `${m.nodes_update()} ${item.latest}` : m.nodes_change_version()}
      </Button>
      <Button variant="ghost" onClick={() => go("remove")}>
        <HugeiconsIcon icon={PackageRemoveIcon} />
        {m.nodes_remove()}
      </Button>
    </div>
  );
}

/** The nodes of a package. A community package also shows the registry that it comes from. */
function Detail({ item }: { item: PackageView }) {
  return (
    <>
      {item.source === "env" && <p className="text-pretty text-center">{m.nodes_set_by_env()}</p>}
      {item.nodes.length > 0 && (
        <div className="flex flex-col gap-2">
          <h3 className="text-center text-muted-foreground">{m.nav_nodes()}</h3>
          <ul className="divide-y rounded-xl border">
            {item.nodes.map((node) => (
              <li key={node.type} className="flex flex-col px-4 py-3">
                <span className="font-medium">{node.label}</span>
                {node.description && (
                  <span className="text-pretty text-muted-foreground">{node.description}</span>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
      {item.registry && (
        <p className="text-center text-muted-foreground" title={item.registry.url}>
          {item.verified ? m.nodes_verified() : m.nodes_community()} · {item.registry.name}
        </p>
      )}
    </>
  );
}

type StepProps = {
  model: NodesPageModel;
  item: PackageView;
  back: () => void;
  detail: Panel;
};

function Install({ model, item, back, detail }: StepProps) {
  const done = m.nodes_installed_done({ name: item.label });
  const { registry, latest } = item;
  if (registry && latest) {
    const community = {
      name: item.name,
      label: item.label,
      version: latest,
      registry,
      verified: item.verified,
    };
    return (
      <>
        <h3 className="text-center font-medium">{m.nodes_install_title({ name: item.label })}</h3>
        <p className="text-center text-pretty text-muted-foreground">
          <CommunitySource item={community} />
        </p>
        <CommunityInstallForm
          centered
          item={community}
          busy={model.busy}
          onCancel={back}
          onConfirm={() =>
            void model.run(
              () =>
                installNodePackageFn({
                  data: {
                    name: item.name,
                    registry: registry.url,
                    version: latest,
                    acceptRisk: true,
                  },
                }),
              done,
              detail,
            )
          }
        />
      </>
    );
  }
  return (
    <>
      <h3 className="text-center font-medium">{m.nodes_install_title({ name: item.label })}</h3>
      <p className="text-center text-pretty">
        {m.nodes_install_text({ name: latest ? `${item.name} ${latest}` : item.name })}
      </p>
      <Buttons>
        <Button autoFocus variant="outline" disabled={model.busy} onClick={back}>
          {m.common_cancel()}
        </Button>
        <Button
          disabled={model.busy}
          onClick={() =>
            void model.run(() => installNodePackageFn({ data: { name: item.name } }), done, detail)
          }
        >
          {model.busy ? <Spinner /> : <HugeiconsIcon icon={PackageAddIcon} />}
          {model.busy ? m.nodes_installing() : m.nodes_install()}
        </Button>
      </Buttons>
    </>
  );
}

/** Picks another version of an installed package, newer or older. The change needs no restart. */
function Version({ model, item, installed, back, detail }: StepProps & { installed: string }) {
  const [versions, setVersions] = useState<string[] | null>(null);
  const [target, setTarget] = useState<string | null>(null);
  const [accepted, setAccepted] = useState(false);
  const leave = useRef(back);
  leave.current = back;
  const community = item.registry !== null;

  useEffect(() => {
    getNodePackageVersionsFn({ data: { name: item.name } }).then(
      (found) => {
        setVersions(found.versions);
        setTarget(found.versions.find((version) => version !== installed) ?? null);
      },
      (error) => {
        toast.error(errorText(error));
        leave.current();
      },
    );
  }, [item.name, installed]);

  const action =
    target === null
      ? m.nodes_change()
      : isNewer(target, installed)
        ? m.nodes_update()
        : m.nodes_downgrade();
  return (
    <>
      <h3 className="text-center font-medium">{m.nodes_version_title({ name: item.label })}</h3>
      <p className="text-center text-pretty">{m.nodes_version_text()}</p>
      {versions === null ? (
        <p className="flex items-center justify-center gap-2 text-muted-foreground">
          <Spinner />
          {m.nodes_versions_loading()}
        </p>
      ) : versions.every((version) => version === installed) ? (
        <p className="text-center text-muted-foreground">
          {m.nodes_versions_none({ version: installed })}
        </p>
      ) : (
        <div className="flex items-center justify-center gap-3">
          <span className="tabular-nums text-muted-foreground">{installed}</span>
          <span aria-hidden="true">→</span>
          <Select
            items={versions.map((version) => ({ value: version, label: version }))}
            value={target ?? ""}
            onValueChange={(next) => setTarget(next)}
          >
            <SelectTrigger className="w-40" aria-label={m.nodes_version()}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {versions.map((version) => (
                <SelectItem key={version} value={version} disabled={version === installed}>
                  {version === installed ? m.nodes_version_current({ version }) : version}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}
      {community && (
        <>
          <RiskWarning
            title={m.nodes_version_not_checked()}
            lead={m.nodes_version_not_checked_text()}
          />
          <AcceptRisk checked={accepted} disabled={model.busy} onChange={setAccepted}>
            {m.nodes_version_trust()}
          </AcceptRisk>
        </>
      )}
      <Buttons>
        <Button autoFocus variant="outline" disabled={model.busy} onClick={back}>
          {m.common_cancel()}
        </Button>
        <Button
          variant={community ? "destructive" : "default"}
          disabled={model.busy || target === null || (community && !accepted)}
          onClick={() =>
            target &&
            void model.run(
              () =>
                updateNodePackageFn({
                  data: { name: item.name, version: target, acceptRisk: community },
                }),
              m.nodes_version_done({ name: item.label, version: target }),
              detail,
            )
          }
        >
          {model.busy && <Spinner />}
          {model.busy ? m.nodes_changing() : action}
        </Button>
      </Buttons>
    </>
  );
}

/** Adds a community registry, after the admin reads what it means. */
function AddRegistry({ model }: { model: NodesPageModel }) {
  const [url, setUrl] = useState("");
  const [accepted, setAccepted] = useState(false);
  const urlId = useId();
  const ready = accepted && url.trim().startsWith("https://");
  return (
    <>
      <Header>
        <Title>{m.nodes_add_registry()}</Title>
      </Header>
      <Step>
        <p className="text-center text-pretty text-muted-foreground">{m.nodes_registry_help()}</p>
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (!ready || model.busy) return;
            void model.run(
              () => addNodeRegistryFn({ data: { url: url.trim(), acceptRisk: true } }),
              m.nodes_registry_added(),
              null,
            );
          }}
        >
          <div className="flex flex-col gap-1.5">
            <label htmlFor={urlId}>{m.nodes_registry_address()}</label>
            <Input
              id={urlId}
              type="url"
              value={url}
              disabled={model.busy}
              placeholder="https://example.com/registry.json"
              autoComplete="off"
              spellCheck={false}
              onChange={(event) => setUrl(event.target.value)}
            />
          </div>
          <RiskWarning title={m.nodes_anybody_can_make_registry()} lead={m.nodes_registry_risk()} />
          <AcceptRisk checked={accepted} disabled={model.busy} onChange={setAccepted}>
            {m.nodes_registry_trust()}
          </AcceptRisk>
          <Buttons>
            <Button type="button" variant="outline" disabled={model.busy} onClick={model.close}>
              {m.common_cancel()}
            </Button>
            <Button type="submit" variant="destructive" disabled={model.busy || !ready}>
              {model.busy && <Spinner />}
              {model.busy ? m.nodes_registry_adding() : m.nodes_add_registry_button()}
            </Button>
          </Buttons>
        </form>
      </Step>
    </>
  );
}

function RemoveRegistry({
  model,
  registry,
}: {
  model: NodesPageModel;
  registry: { name: string; url: string };
}) {
  return (
    <>
      <Header>
        <Title>{m.nodes_remove_title({ name: registry.name })}</Title>
      </Header>
      <Step>
        <p className="break-all text-center font-mono text-muted-foreground">{registry.url}</p>
        <p className="text-center text-pretty">{m.nodes_registry_removed_text()}</p>
        <Buttons>
          <Button autoFocus variant="outline" disabled={model.busy} onClick={model.close}>
            {m.nodes_keep()}
          </Button>
          <Button
            variant="destructive"
            disabled={model.busy}
            onClick={() =>
              void model.run(
                () => removeNodeRegistryFn({ data: { url: registry.url } }),
                m.nodes_removed_done({ name: registry.name }),
                null,
              )
            }
          >
            {model.busy && <Spinner />}
            {model.busy ? m.nodes_removing() : m.nodes_remove()}
          </Button>
        </Buttons>
      </Step>
    </>
  );
}
