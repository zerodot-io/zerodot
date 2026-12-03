// SPDX-License-Identifier: AGPL-3.0-only

import { ArrowRight01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { Fragment, useState } from "react";
import { m } from "../../lib/i18n";
import { NodeIcon } from "../node-icon";
import type { NodePackagesModel } from "../node-packages";
import { Actions, EmptyList, PackageDetail, Status, sourceName, Toolbar } from "./shared";

const COLUMNS =
  "grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 px-3 md:grid-cols-[minmax(0,1fr)_4rem_9rem_10rem_15rem]";

/** Design 3: a dense ledger. One line for each package. A row opens in place. */
export function LedgerDesign({ model }: { model: NodePackagesModel }) {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <div className="flex flex-col gap-6">
      <Toolbar model={model} />
      {model.groups.length > 0 && (
        <div>
          <div
            aria-hidden="true"
            className={`${COLUMNS} border-b py-2 text-muted-foreground max-md:hidden`}
          >
            <span>Package</span>
            <span className="text-right">Nodes</span>
            <span>{m.nodes_version()}</span>
            <span>Source</span>
            <span />
          </div>
          {model.groups.map((group) => (
            <Fragment key={group.key}>
              <h2 className="border-b bg-muted/50 px-3 py-1.5 font-medium">{group.title}</h2>
              <ul>
                {group.items.map((item) => {
                  const on = open === item.name;
                  return (
                    <li key={item.name} className="border-b">
                      <div className={`${COLUMNS} min-h-12 py-1.5 hover:bg-muted/40`}>
                        <button
                          type="button"
                          aria-expanded={on}
                          onClick={() => setOpen(on ? null : item.name)}
                          className="flex min-w-0 items-center gap-2 self-stretch text-left"
                        >
                          <HugeiconsIcon
                            icon={ArrowRight01Icon}
                            aria-hidden="true"
                            className={`size-4 shrink-0 text-muted-foreground transition-transform duration-200 ease-out ${on ? "rotate-90" : ""}`}
                          />
                          <NodeIcon
                            name={item.icon ?? "PackageIcon"}
                            src={item.iconUrl ?? undefined}
                          />
                          <span className="shrink-0 font-medium">{item.label}</span>
                          <span className="truncate font-mono text-muted-foreground">
                            {item.name}
                          </span>
                        </button>
                        <span className="text-right tabular-nums max-md:hidden">
                          {item.nodes.length}
                        </span>
                        <span className="min-w-0 tabular-nums max-md:hidden">
                          <Status item={item} />
                        </span>
                        <span className="truncate text-muted-foreground max-md:hidden">
                          {sourceName(item)}
                        </span>
                        <span className="flex justify-end">
                          <Actions item={item} model={model} />
                        </span>
                      </div>
                      <div
                        inert={!on}
                        className={`grid transition-[grid-template-rows] duration-200 ease-[cubic-bezier(0.23,1,0.32,1)] motion-reduce:transition-none ${on ? "grid-rows-[1fr]" : "grid-rows-[0fr]"}`}
                      >
                        <div className="overflow-hidden">
                          <div className="max-w-prose py-4 pr-3 pl-9">
                            <PackageDetail item={item} />
                          </div>
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </Fragment>
          ))}
        </div>
      )}
      <EmptyList model={model} />
      {model.registries}
    </div>
  );
}
