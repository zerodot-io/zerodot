// SPDX-License-Identifier: AGPL-3.0-only

/**
 * A signal that aborts when one of the sources aborts. Call `dispose` when the work ends.
 *
 * Use it in place of `AbortSignal.any` when a source lives as long as the process, like the
 * shutdown signal. Node 22 keeps a list of every signal made from a source, and scans the whole
 * list each time one of them is garbage collected. After many runs the worker then spends all its
 * time there, and cannot renew the locks of its jobs.
 */
export function linkSignals(sources: (AbortSignal | undefined)[]): {
  signal: AbortSignal;
  dispose(): void;
} {
  const controller = new AbortController();
  const removers: (() => void)[] = [];
  const dispose = () => {
    for (const remove of removers.splice(0)) remove();
  };
  for (const source of sources) {
    if (!source) continue;
    if (source.aborted) {
      controller.abort(source.reason);
      dispose();
      break;
    }
    const onAbort = () => {
      controller.abort(source.reason);
      dispose();
    };
    source.addEventListener("abort", onAbort, { once: true });
    removers.push(() => source.removeEventListener("abort", onAbort));
  }
  return { signal: controller.signal, dispose };
}
