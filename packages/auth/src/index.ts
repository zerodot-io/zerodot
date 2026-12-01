// SPDX-License-Identifier: AGPL-3.0-only
import { passkey } from "@better-auth/passkey";
import {
  type Db,
  firstOrganizationId,
  hasPendingInvitation,
  PERSONAL_SLUG_PREFIX,
  schema,
} from "@zerodot/db";
import { type BetterAuthPlugin, betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError } from "better-auth/api";
import { organization, twoFactor } from "better-auth/plugins";
import { MIN_PASSWORD_LENGTH } from "./constants";

export type AuthOptions = {
  db: Db;
  baseURL: string;
  secret: string;
  /** Other origins that may call the auth routes. `ZERODOT_BASE_URL` is always trusted. */
  trustedOrigins?: string[];
  /** True, or a function that answers per signup (for a setting an admin can change at run time). */
  signupDisabled?: boolean | (() => boolean | Promise<boolean>);
  /** Emails (lower case) that may sign up when signup is off: the instance admins. */
  signupAllowEmails?: string[];
  /** Counters for the rate limit. Share them between processes (Valkey). Default: memory of this process. */
  rateLimitStorage?: {
    consume: (
      key: string,
      rule: { window: number; max: number },
    ) => Promise<{ allowed: boolean; retryAfter: number | null }>;
  };
  /**
   * The header that holds the client address for the rate limit. The server must set it on every
   * request and drop any value that the caller sent. Without it, the limit uses `X-Forwarded-For`.
   */
  clientIpHeader?: string;
  /** Framework plugins (cookie handling). Must be last. */
  extraPlugins?: BetterAuthPlugin[];
};

const PERSONAL_PROJECT_NAME = "Personal";

function personalSlug() {
  return `${PERSONAL_SLUG_PREFIX}${crypto.randomUUID().slice(0, 8)}`;
}

/** An invitation stays valid for this long. */
const INVITATION_TTL_SECONDS = 7 * 24 * 60 * 60;

export function createAuth({
  db,
  baseURL,
  secret,
  trustedOrigins = [],
  signupDisabled = false,
  signupAllowEmails = [],
  extraPlugins = [],
  rateLimitStorage,
  clientIpHeader,
}: AuthOptions) {
  const auth = betterAuth({
    baseURL,
    secret,
    trustedOrigins,
    database: drizzleAdapter(db, { provider: "pg", schema }),
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: false,
      minPasswordLength: MIN_PASSWORD_LENGTH,
    },
    // Sign-in, sign-up and password change allow 3 calls per 10 s for each IP. The 2FA routes
    // allow 3 per 10 s too. Turned on in every mode but development.
    rateLimit: {
      enabled: process.env.NODE_ENV !== "development",
      ...(rateLimitStorage ? { customStorage: rateLimitStorage } : {}),
    },
    ...(clientIpHeader ? { advanced: { ipAddress: { ipAddressHeaders: [clientIpHeader] } } } : {}),
    // Emails are not verified, so a change takes effect at once.
    user: {
      changeEmail: { enabled: true, updateEmailWithoutVerification: true },
      // The language the user picked. Only the web server function sets it, after it checks the value.
      additionalFields: { locale: { type: "string", required: false, input: false } },
    },
    databaseHooks: {
      user: {
        create: {
          before: async (user) => {
            const disabled =
              typeof signupDisabled === "function" ? await signupDisabled() : signupDisabled;
            if (!disabled) return;
            // An instance admin can make the first account on a server that starts with signup off.
            if (signupAllowEmails.includes(user.email.trim().toLowerCase())) return;
            // Invitations still work when public signup is off.
            if (!(await hasPendingInvitation(db, user.email))) {
              throw new APIError("FORBIDDEN", { message: "Signup is disabled" });
            }
          },
          after: async (user) => {
            // Invited users join the inviting project. Do not add a personal one.
            if (await hasPendingInvitation(db, user.email)) return;
            await auth.api.createOrganization({
              body: { name: PERSONAL_PROJECT_NAME, slug: personalSlug(), userId: user.id },
            });
          },
        },
      },
      session: {
        create: {
          before: async (session) => {
            const activeOrganizationId = await firstOrganizationId(db, session.userId);
            return { data: { ...session, activeOrganizationId } };
          },
        },
      },
    },
    plugins: [
      organization({
        invitationExpiresIn: INVITATION_TTL_SECONDS,
        // A new invite for the same address cancels the open one. One open invite per address.
        cancelPendingInvitationsOnReInvite: true,
        // No email provider yet. The admin copies the invite link from the project settings.
        // To send email later, send the link `${baseURL}/invite/${data.id}` to `data.email` here.
        sendInvitationEmail: async () => {},
      }),
      // Only a signed-in user can add a passkey, so passkeys do not go around the signup switch.
      passkey({ rpID: new URL(baseURL).hostname, rpName: "zerodot", origin: baseURL }),
      // Authenticator app (TOTP) and backup codes. The secret and the codes are encrypted at rest.
      // After 10 wrong codes in a row the account is locked for 15 minutes (plugin default).
      twoFactor({ issuer: "zerodot" }),
      ...extraPlugins,
    ],
  });
  return auth;
}

export type Auth = ReturnType<typeof createAuth>;
