// SPDX-License-Identifier: AGPL-3.0-only
// No imports: services.server and admin.server both read it.

export type AdminConfig = {
  /** ZERODOT_ADMIN_UI. When false, every admin function acts as if the page does not exist. */
  enabled: boolean;
  /** ZERODOT_ADMIN_EMAILS, lower case. When empty, the first user to sign up is the admin. */
  emails: string[];
};

export function adminConfig(env: Record<string, string | undefined> = process.env): AdminConfig {
  const emails = (env.ZERODOT_ADMIN_EMAILS ?? "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter((e) => e !== "");
  return { enabled: (env.ZERODOT_ADMIN_UI ?? "true").trim().toLowerCase() !== "false", emails };
}
