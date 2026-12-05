// SPDX-License-Identifier: AGPL-3.0-only
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import type { DbHandle } from "./client";

// Arbitrary constant key. Serializes concurrent starters (web replicas).
const MIGRATION_LOCK_KEY = 7_340_001;
const LOCK_RETRY_MS = 250;

export const MIGRATIONS_FOLDER = fileURLToPath(new URL("../drizzle", import.meta.url));

/**
 * Apply the migrations. One starter at a time does it, the others wait.
 *
 * The lock belongs to a transaction, so it also works through PgBouncer in transaction mode. A
 * session lock does not: lock and unlock can reach different server connections, and the lock stays
 * forever. Waiters do not block in the database, because each would hold a pooled connection that
 * the migration needs. The pool must have 2 connections or more: one holds the lock, one migrates.
 */
export async function runMigrations({ db, client }: DbHandle, folder = MIGRATIONS_FOLDER) {
  // With 1 connection, the migration waits for the connection that holds the lock, forever.
  if (client.options.max < 2) {
    throw new Error(
      "The database pool needs 2 connections or more. Set ZERODOT_DB_POOL_MAX to 2 or more.",
    );
  }
  for (;;) {
    const done = await client.begin(async (tx) => {
      const [row] = await tx<{ locked: boolean }[]>`
        select pg_try_advisory_xact_lock(${MIGRATION_LOCK_KEY}) as locked`;
      if (!row?.locked) return false;
      // This transaction does nothing while the migration runs. The server must not end it.
      await tx`set local idle_in_transaction_session_timeout = 0`;
      await migrate(db, { migrationsFolder: folder });
      return true;
    });
    if (done) return;
    await sleep(LOCK_RETRY_MS);
  }
}
