// SPDX-License-Identifier: AGPL-3.0-only

/** Longest time a readiness probe waits for its checks. */
export const READY_TIMEOUT_MS = 2000;

/**
 * True when every check passes in time. The time limit matters: while ioredis reconnects, it holds
 * commands in a queue, so a ping without a limit does not return.
 */
export async function checkReady(
  checks: (() => Promise<unknown>)[],
  timeoutMs = READY_TIMEOUT_MS,
): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("readiness check timed out")), timeoutMs);
  });
  try {
    await Promise.race([Promise.all(checks.map(async (check) => check())), limit]);
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}
