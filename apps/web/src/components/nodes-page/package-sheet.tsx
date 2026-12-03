// SPDX-License-Identifier: AGPL-3.0-only

import {
  Button,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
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
import { Glyph, Status } from "./parts";
import { hasUpdate, type NodesPageModel, type PackageView, type Panel } from "./use-nodes-page";

/**
 * The one surface of the Nodes page. Details, questions, and forms all show here,
 * so a person never moves between a sheet and a dialog.
 */
export function PackageSheet({ model }: { model: NodesPageModel }) {
  const { panel, setPanel, busy, overview } = model;
  // Keeps the content in place while the sheet slides out.
  const last = useRef<Panel | null>(null);
  if (panel) last.current = panel;
  const shown = panel ?? last.current;
  if (!shown || !overview) return null;

  let content: ReactNode;
  if (shown.kind === "add-registry") {
    content = <AddRegistry model={model} />;
  } else if (shown.kind === "remove-registry") {
    content = <RemoveRegistry model={model} registry={shown.registry} />;
  } else {
    const item = overview.packages.find((entry) => entry.name === shown.name);
    if (!item) return null;
    content = <PackagePanel model={model} item={item} step={shown.step} />;
  }

  return (
    <Sheet open={panel !== null} onOpenChange={(open) => !open && !busy && setPanel(null)}>
      <SheetContent className="w-[28rem]">{content}</SheetContent>
    </Sheet>
  );
}

/** The body of one step. A new step comes in with a short move, so the change is clear. */
function Step({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4 transition-[opacity,translate] duration-200 ease-[cubic-bezier(0.23,1,0.32,1)] starting:translate-x-2 starting:opacity-0 motion-reduce:starting:translate-x-0">
      {children}
    </div>
  );
}

function Buttons({ children }: { children: ReactNode }) {
  return <div className="flex justify-end gap-2">{children}</div>;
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
  const go = (next: typeof asked) =>
    model.setPanel({ kind: "package", name: item.name, step: next });
  const back = () => go("detail");
  const detail: Panel = { kind: "package", name: item.name, step: "detail" };

  return (
    <>
      <SheetHeader>
        <div className="flex items-center gap-3">
          <Glyph item={item} />
          <div className="flex min-w-0 flex-col">
            <SheetTitle>{item.label}</SheetTitle>
            <Status item={item} />
          </div>
        </div>
        {step === "detail" && <Actions model={model} item={item} go={go} />}
      </SheetHeader>
      <Step key={`${item.name}:${step}`}>
        {step === "detail" && <Detail item={item} />}
        {step === "install" && <Install model={model} item={item} back={back} detail={detail} />}
        {step === "version" && item.version !== null && (
          <Version model={model} item={item} installed={item.version} back={back} detail={detail} />
        )}
        {step === "remove" && (
          <>
            <h3 className="font-medium">{m.nodes_remove_title({ name: item.label })}</h3>
            <p className="text-pretty">{m.nodes_remove_text({ name: item.name })}</p>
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
                {model.busy && <Spinner />}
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
        {m.nodes_install()}
      </Button>
    );
  }
  return (
    <div className="flex gap-2">
      <Button variant={hasUpdate(item) ? "default" : "outline"} onClick={() => go("version")}>
        {hasUpdate(item) ? `${m.nodes_update()} ${item.latest}` : m.nodes_version()}
      </Button>
      <Button variant="ghost" onClick={() => go("remove")}>
        {m.nodes_remove()}
      </Button>
    </div>
  );
}

/** Everything about one package: text, source, and its nodes. */
function Detail({ item }: { item: PackageView }) {
  return (
    <>
      {item.description && <p className="text-pretty">{item.description}</p>}
      {item.source === "env" && <p className="text-pretty">{m.nodes_set_by_env()}</p>}
      <dl className="grid grid-cols-[6rem_1fr] gap-y-1">
        <dt className="text-muted-foreground">{m.nodes_package()}</dt>
        <dd className="break-all font-mono">{item.name}</dd>
        <dt className="text-muted-foreground">{m.nodes_source()}</dt>
        <dd title={item.registry?.url}>
          {item.registry
            ? `${item.verified ? m.nodes_verified() : m.nodes_community()} · ${item.registry.name}`
            : "zerodot"}
        </dd>
      </dl>
      {item.nodes.length > 0 && (
        <ul className="divide-y border-y">
          {item.nodes.map((node) => (
            <li key={node.type} className="flex flex-col py-2">
              <span className="font-medium">{node.label}</span>
              {node.description && (
                <span className="text-pretty text-muted-foreground">{node.description}</span>
              )}
            </li>
          ))}
        </ul>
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
        <h3 className="font-medium">{m.nodes_install_title({ name: item.label })}</h3>
        <p className="text-pretty text-muted-foreground">
          <CommunitySource item={community} />
        </p>
        <CommunityInstallForm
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
      <h3 className="font-medium">{m.nodes_install_title({ name: item.label })}</h3>
      <p className="text-pretty">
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
          {model.busy && <Spinner />}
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
      <h3 className="font-medium">{m.nodes_version_title({ name: item.label })}</h3>
      <p className="text-pretty">{m.nodes_version_text()}</p>
      {versions === null ? (
        <p className="flex items-center gap-2 text-muted-foreground">
          <Spinner />
          {m.nodes_versions_loading()}
        </p>
      ) : versions.every((version) => version === installed) ? (
        <p className="text-muted-foreground">{m.nodes_versions_none({ version: installed })}</p>
      ) : (
        <div className="flex items-center gap-3">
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
      <SheetHeader>
        <SheetTitle>{m.nodes_add_registry()}</SheetTitle>
      </SheetHeader>
      <Step>
        <p className="text-pretty text-muted-foreground">{m.nodes_registry_help()}</p>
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
            <Button
              type="button"
              variant="outline"
              disabled={model.busy}
              onClick={() => model.setPanel(null)}
            >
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
      <SheetHeader>
        <SheetTitle>{m.nodes_remove_title({ name: registry.name })}</SheetTitle>
      </SheetHeader>
      <Step>
        <p className="break-all font-mono text-muted-foreground">{registry.url}</p>
        <p className="text-pretty">{m.nodes_registry_removed_text()}</p>
        <Buttons>
          <Button
            autoFocus
            variant="outline"
            disabled={model.busy}
            onClick={() => model.setPanel(null)}
          >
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
