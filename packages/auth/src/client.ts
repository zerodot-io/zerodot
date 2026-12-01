// SPDX-License-Identifier: AGPL-3.0-only
import { passkeyClient } from "@better-auth/passkey/client";
import { organizationClient, twoFactorClient } from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";

export { MIN_PASSWORD_LENGTH } from "./constants";

export const authClient = createAuthClient({
  plugins: [organizationClient(), passkeyClient(), twoFactorClient()],
});
