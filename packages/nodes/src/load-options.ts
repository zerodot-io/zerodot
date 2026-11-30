// SPDX-License-Identifier: AGPL-3.0-only
import {
  type ConfigPath,
  type LoadedOptionsPage,
  type NodeRegistry,
  normalizeLoadedOptions,
  plainConfigValues,
  type ResolvedCredential,
} from "@zerodot/engine";

/** A loader that takes longer fails, and the field shows the error. */
export const LOAD_OPTIONS_TIMEOUT_MS = 20_000;

export type LoadNodeOptionsInput = {
  nodeType: string;
  /** The name of the loader in `loadOptions` of the node. */
  loader: string;
  config: Record<string, unknown>;
  /** Where the field is in the config. Default: the top level, with no key. */
  path?: ConfigPath;
  /** The credential of the node, already opened (see `openCredential`). */
  credential: ResolvedCredential | null;
  search?: string;
  cursor?: string;
  timeoutMs?: number;
};

function secretsOf(data: unknown, found: string[] = []): string[] {
  if (typeof data === "string") {
    if (data.length >= 4) found.push(data);
  } else if (data !== null && typeof data === "object") {
    for (const item of Object.values(data)) secretsOf(item, found);
  }
  return found;
}

/**
 * Runs an options loader of a node for the editor. The caller checks that the user may use the
 * credential. An error message never holds a value of the credential.
 */
export async function loadNodeOptions(
  registry: NodeRegistry,
  input: LoadNodeOptionsInput,
): Promise<LoadedOptionsPage> {
  const definition = registry.get(input.nodeType);
  if (!definition) throw new Error(`Unknown node type "${input.nodeType}"`);
  const loaders = definition.loadOptions ?? {};
  const loader = Object.hasOwn(loaders, input.loader) ? loaders[input.loader] : undefined;
  if (typeof loader !== "function") {
    throw new Error(`The node has no options loader "${input.loader}"`);
  }
  if (input.credential && !(definition.credentialTypes ?? []).includes(input.credential.type)) {
    throw new Error("The node does not use this credential type");
  }
  const timeoutMs = input.timeoutMs ?? LOAD_OPTIONS_TIMEOUT_MS;
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`The options did not load in ${Math.round(timeoutMs / 1000)} s`));
      controller.abort();
    }, timeoutMs);
  });
  try {
    const result = await Promise.race([
      Promise.resolve(
        loader({
          config: plainConfigValues(input.config),
          path: input.path ?? [],
          credential: input.credential,
          search: input.search?.trim() ? input.search.trim() : undefined,
          cursor: input.cursor || undefined,
          signal: controller.signal,
        }),
      ),
      timeout,
    ]);
    return normalizeLoadedOptions(result);
  } catch (error) {
    let message = error instanceof Error ? error.message : "Could not load the options";
    for (const secret of secretsOf(input.credential?.data)) {
      message = message.split(secret).join("***");
    }
    throw new Error(message.slice(0, 300));
  } finally {
    clearTimeout(timer);
  }
}
