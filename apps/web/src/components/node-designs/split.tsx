// SPDX-License-Identifier: AGPL-3.0-only

import { useIsMobile } from "@zerodot/ui";
import { type KeyboardEvent, useState } from "react";
import { hasUpdate, type NodePackagesModel, STATUS } from "../node-packages";
import { Actions, EmptyList, Glyph, PackageDetail, PackageSheet, Status, Toolbar } from "./shared";

/** Design 2: a list on the left, the selected package on the right. Arrow keys move. */
export function SplitDesign({ model }: { model: NodePackagesModel }) {
  const [selected, setSelected] = useState<string | null>(null);
  const mobile = useIsMobile();
  const items = model.groups.flatMap((group) => group.items);
  const current = items.find((item) => item.name === selected) ?? items[0];

  function move(event: KeyboardEvent<HTMLElement>) {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>("button")];
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const next = buttons[at + (event.key === "ArrowDown" ? 1 : -1)];
    next?.focus();
    next?.click();
  }

  return (
    <div className="flex flex-col gap-6">
      <Toolbar model={model} />
      {current && (
        <div className="grid overflow-hidden rounded-xl border md:h-[36rem] md:grid-cols-[18rem_1fr]">
          <nav aria-label="Packages" onKeyDown={move} className="overflow-y-auto p-2 md:border-r">
            {model.groups.map((group) => (
              <div key={group.key} className="flex flex-col gap-0.5 pb-3 last:pb-0">
                <h2 className="px-2 py-1 text-muted-foreground">{group.title}</h2>
                {group.items.map((item) => (
                  <button
                    key={item.name}
                    type="button"
                    aria-current={!mobile && item.name === current.name}
                    onClick={() => setSelected(item.name)}
                    className="flex items-center gap-3 rounded-lg p-2 text-left hover:bg-muted/50 aria-[current=true]:bg-muted"
                  >
                    <Glyph item={item} className="size-8 bg-background shadow-default" />
                    <span className="min-w-0 flex-1 truncate font-medium">{item.label}</span>
                    {item.version !== null && (
                      <span
                        aria-hidden="true"
                        className={`size-1.5 shrink-0 rounded-full ${hasUpdate(item) ? "bg-primary" : STATUS[item.status].dot}`}
                      />
                    )}
                  </button>
                ))}
              </div>
            ))}
          </nav>
          {!mobile && (
            <article aria-label={current.label} className="flex min-w-0 flex-col">
              <header className="flex flex-wrap items-center justify-between gap-4 border-b p-6">
                <div className="flex min-w-0 items-center gap-4">
                  <Glyph item={current} className="size-12" />
                  <div className="flex min-w-0 flex-col">
                    <h3 className="font-medium">{current.label}</h3>
                    <Status item={current} />
                  </div>
                </div>
                <Actions item={current} model={model} solo />
              </header>
              <div key={current.name} className="min-h-0 flex-1 overflow-y-auto p-6">
                <PackageDetail item={current} />
              </div>
            </article>
          )}
        </div>
      )}
      <EmptyList model={model} />
      {model.registries}
      {mobile && <PackageSheet name={selected} model={model} onClose={() => setSelected(null)} />}
    </div>
  );
}
