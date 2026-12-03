// SPDX-License-Identifier: AGPL-3.0-only

import { Link } from "@tanstack/react-router";
import { Skeleton } from "@zerodot/ui";
import { m } from "../../lib/i18n";
import { useNodePackages } from "../node-packages";
import { NodeIndexDesign } from "./index-view";
import { LedgerDesign } from "./ledger";
import { ShelfDesign } from "./shelf";
import { SplitDesign } from "./split";
import { TilesDesign } from "./tiles";

// Temporary: five designs to compare. Keep one, then delete the others and the switcher.
const DESIGNS = [
  { name: "Tiles", View: TilesDesign },
  { name: "Split", View: SplitDesign },
  { name: "Ledger", View: LedgerDesign },
  { name: "Index", View: NodeIndexDesign },
  { name: "Shelf", View: ShelfDesign },
];

function Switcher({ design, install }: { design: number; install?: string }) {
  return (
    <nav
      aria-label="Design"
      className="fixed bottom-4 left-1/2 z-40 flex -translate-x-1/2 gap-1 rounded-xl border bg-background p-1 shadow-elevation-xl"
    >
      {DESIGNS.map((option, index) => {
        const value = index + 1;
        return (
          <Link
            key={option.name}
            to="/system/nodes"
            search={{ install, design: value }}
            replace
            resetScroll={false}
            aria-current={value === design ? "page" : undefined}
            className="rounded-lg px-2.5 py-1 whitespace-nowrap text-muted-foreground transition-transform duration-150 ease-out hover:text-foreground active:scale-[0.97] aria-[current=page]:bg-muted aria-[current=page]:font-medium aria-[current=page]:text-foreground"
          >
            {value} <span className="max-sm:sr-only">{option.name}</span>
          </Link>
        );
      })}
    </nav>
  );
}

/** The Nodes page of the System section: what is installed, and what one can install. */
export function NodePackagesSection({
  install,
  design = 1,
}: {
  install?: string;
  design?: number;
}) {
  const model = useNodePackages(install);
  const { overview } = model;
  const View = DESIGNS[design - 1]?.View ?? TilesDesign;

  return (
    <div className="flex flex-col gap-6 pb-16">
      {overview ? (
        <>
          <p className="max-w-prose text-pretty text-muted-foreground">
            zerodot comes with the core nodes. Install a package to add more nodes, for example
            databases, email, or chat apps.
            {!overview.installEnabled &&
              " Installing is off on this instance (ZERODOT_NODES_INSTALL)."}
          </p>
          {model.linkNotice && (
            <p className="max-w-prose text-pretty font-medium">{model.linkNotice}</p>
          )}
          <View model={model} />
          {overview.catalogError && (
            <p className="text-muted-foreground">
              The list of packages could not be read: {overview.catalogError}
            </p>
          )}
        </>
      ) : (
        <div role="status" aria-label={m.nodes_loading()} className="flex flex-col gap-2">
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <Skeleton key={i} className="h-16 w-full rounded-xl" />
          ))}
        </div>
      )}
      {model.dialogs}
      <Switcher design={design} install={install} />
    </div>
  );
}
