// SPDX-License-Identifier: AGPL-3.0-only
import { createAuth } from "@zerodot/auth";
import { blobSetup, checkBlobSetupFromEnv } from "@zerodot/blob";
import {
  createDb,
  getSignupDisabled,
  parseSecretKey,
  runMigrations,
  setBlobSetup,
} from "@zerodot/db";
import {
  createConnection,
  createRunQueues,
  createRunWaiter,
  createSystemQueue,
} from "@zerodot/queue";
import { z } from "zod";
import { adminConfig } from "./admin-config";
import { valkeyRateLimitStorage } from "./auth-rate-limit";
import { CLIENT_IP_HEADER } from "./client-ip";
import { createHeldLimiter } from "./held-limit";

const int = (fallback: number) => z.coerce.number().int().positive().default(fallback);

const env = z.object({
  DATABASE_URL: z.string().min(1),
  VALKEY_URL: z.string().min(1),
  /** 32 bytes, base64. The server does not start without it. */
  ZERODOT_SECRET_KEY: z.string().min(1),
  BETTER_AUTH_SECRET: z.string().min(32),
  ZERODOT_BASE_URL: z.string().url().default("http://localhost:3000"),
  /** More origins that may call the sign-in routes, comma separated. A host can start with `*.`. */
  ZERODOT_TRUSTED_ORIGINS: z
    .string()
    .default("")
    .transform((v) =>
      v
        .split(",")
        .map((o) => o.trim())
        .filter((o) => o !== ""),
    ),
  /** Read the caller address from X-Forwarded-For. Turn it on only behind a proxy that sets it. */
  ZERODOT_TRUST_PROXY: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
  ZERODOT_SIGNUP_DISABLED: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
  ZERODOT_MAX_WEBHOOK_BODY_BYTES: int(5 * 1024 * 1024),
  ZERODOT_TABLE_MAX_ROWS: int(100_000),
  /** Most Postgres connections one process opens. */
  ZERODOT_DB_POOL_MAX: int(10),
  /** Calls for each webhook token in one minute. 0 turns the limit off. */
  ZERODOT_WEBHOOK_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().min(0).default(6000),
  ZERODOT_API_RATE_LIMIT_PER_MINUTE: int(600),
  /**
   * An admin API key that you choose, for scripted setup. The first call with it saves it in the
   * project `ZERODOT_BOOTSTRAP_PROJECT` (default: the oldest project), so sign up first.
   */
  ZERODOT_BOOTSTRAP_API_KEY: z
    .string()
    .regex(/^zerodot_[A-Za-z0-9_-]{32,}$/, "Use zerodot_ and at least 32 letters, digits, - or _")
    .optional()
    .or(z.literal("").transform(() => undefined)),
  ZERODOT_BOOTSTRAP_PROJECT: z
    .string()
    .optional()
    .transform((v) => v || undefined),
  /** `wait=true` on the API holds a request at most this long. */
  ZERODOT_WEBHOOK_SYNC_TIMEOUT_MS: int(30_000),
  /** Most requests one process holds open for a run (`wait=true`, response modes). Over it: 503. */
  ZERODOT_MAX_HELD_WEBHOOKS: int(500),
  /** A webhook lookup stays in the process this long. A deactivated hook can answer this long. 0 turns it off. */
  ZERODOT_WEBHOOK_CACHE_MS: z.coerce.number().int().min(0).default(5_000),
});

async function init() {
  const config = env.parse(process.env);
  const secretKey = parseSecretKey(config.ZERODOT_SECRET_KEY);
  const handle = createDb(config.DATABASE_URL, { max: config.ZERODOT_DB_POOL_MAX });
  const connections: ReturnType<typeof createConnection>[] = [];
  const connect = (options?: Parameters<typeof createConnection>[1]) => {
    const connection = createConnection(config.VALKEY_URL, options);
    connections.push(connection);
    return connection;
  };
  try {
    return await start(config, secretKey, handle, connect);
  } catch (error) {
    // A later call starts again. Nothing of this try may stay open.
    for (const connection of connections) connection.disconnect();
    await handle.close();
    throw error;
  }
}

async function start(
  config: z.infer<typeof env>,
  secretKey: ReturnType<typeof parseSecretKey>,
  handle: ReturnType<typeof createDb>,
  /** Opens a Valkey connection that closes when the start fails. */
  connect: (
    options?: Parameters<typeof createConnection>[1],
  ) => ReturnType<typeof createConnection>,
) {
  await runMigrations(handle);
  // Reads of node results get large and binary data back from the blob store.
  setBlobSetup(blobSetup());
  // Tell at boot, not at the first run that writes binary data.
  await checkBlobSetupFromEnv().catch((error) =>
    console.log(
      JSON.stringify({ level: "error", msg: "blobs.not_writable", error: String(error) }),
    ),
  );
  const redis = connect();
  const auth = createAuth({
    db: handle.db,
    baseURL: config.ZERODOT_BASE_URL,
    secret: config.BETTER_AUTH_SECRET,
    trustedOrigins: config.ZERODOT_TRUSTED_ORIGINS,
    // The variable always wins. Without it, the System page setting decides.
    signupDisabled: async () =>
      config.ZERODOT_SIGNUP_DISABLED || (await getSignupDisabled(handle.db)),
    signupAllowEmails: adminConfig().emails,
    // The counters live in Valkey, so every process shares them. The API app sets the header.
    rateLimitStorage: valkeyRateLimitStorage(redis),
    clientIpHeader: CLIENT_IP_HEADER,
  });
  // Node packages load once Valkey is there, so an install in another process reaches this one.
  const { startNodePackages } = await import("./node-packages.server");
  await startNodePackages(handle.db, connect(), (level, msg, fields) =>
    console.log(JSON.stringify({ level, msg, ...fields })),
  );
  const runQueues = createRunQueues(connect({ blocking: true }));
  /** Schedulers and pollers live here, not in the run queue. */
  const systemQueue = createSystemQueue(connect({ blocking: true }));
  return {
    config,
    secretKey,
    /** Caps the requests that wait for a run. Shared by the webhook route and the API. */
    heldLimiter: createHeldLimiter(config.ZERODOT_MAX_HELD_WEBHOOKS),
    db: handle.db,
    /** One round trip to Postgres, for the readiness probe. */
    ping: async () => {
      await handle.client`select 1`;
    },
    auth,
    redis,
    /** Wakes a request that holds for a run. The Valkey subscription is shared by all of them. */
    runWaiter: createRunWaiter(connect()),
    runQueues,
    systemQueue,
    /** SSE readers use XREAD BLOCK. Each reader needs its own connection. */
    readerConnection: () => createConnection(config.VALKEY_URL),
  };
}

// The singleton lives on globalThis. In dev, a hot reload runs this module again. A module level
// variable would start empty, and every reload would open new database and Valkey connections
// and keep the old ones until the server has none left.
const holder = globalThis as typeof globalThis & { zerodotServices?: ReturnType<typeof init> };

/** Lazy singleton. First call connects and runs migrations. */
export function getServices() {
  holder.zerodotServices ??= init().catch((error) => {
    // Do not keep a failed start. The next call tries again, for example when Postgres starts late.
    holder.zerodotServices = undefined;
    throw error;
  });
  return holder.zerodotServices;
}
