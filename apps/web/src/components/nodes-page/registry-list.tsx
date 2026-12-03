// SPDX-License-Identifier: AGPL-3.0-only

import { Button } from "@zerodot/ui";
import { m } from "../../lib/i18n";
import type { NodesPageModel } from "./use-nodes-page";

/** The community registries of this instance, and a way to add or remove one. */
export function RegistryList({ model }: { model: NodesPageModel }) {
  const { overview } = model;
  if (!overview?.installEnabled) return null;
  const { registries, communityEnabled } = overview;
  return (
    <section aria-label={m.nodes_registries()} className="overflow-hidden rounded-xl border">
      <div className="flex items-start justify-between gap-4 bg-muted/50 px-4 py-3 max-md:flex-col max-md:gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <h2 className="flex items-baseline gap-2 font-medium">
            {m.nodes_registries()}
            <span className="font-normal tabular-nums text-muted-foreground">
              {registries.length}
            </span>
          </h2>
          <p className="max-w-prose text-pretty text-muted-foreground">
            {m.nodes_registry_warning()}
          </p>
        </div>
        {communityEnabled && (
          <Button variant="outline" onClick={() => model.setPanel({ kind: "add-registry" })}>
            {m.nodes_add_registry_button()}
          </Button>
        )}
      </div>
      {!communityEnabled && (
        <p className="border-t px-4 py-3 text-pretty">
          {m.nodes_community_off()} <code className="font-mono">ZERODOT_COMMUNITY_NODES=true</code>.
        </p>
      )}
      {registries.length > 0 && (
        <ul className="divide-y border-t">
          {registries.map((registry) => (
            <li key={registry.url} className="flex items-start gap-4 px-4 py-3">
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <span className="flex flex-wrap items-baseline gap-x-2">
                  <span className="font-medium">{registry.name}</span>
                  {!registry.error && (
                    <span className="tabular-nums text-muted-foreground">
                      {registry.count === 1
                        ? m.nodes_registry_count_one()
                        : m.nodes_registry_count({ count: registry.count })}
                    </span>
                  )}
                </span>
                <span className="break-all font-mono text-muted-foreground">{registry.url}</span>
                {registry.error && <span className="text-destructive">{registry.error}</span>}
              </div>
              <Button
                variant="outline"
                onClick={() => model.setPanel({ kind: "remove-registry", registry })}
              >
                {m.nodes_remove()}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
