# Sign-in security

## Two-factor authentication

Two-factor authentication (2FA) asks for a code from an authenticator app after the password. Each user turns it on for their own account. Open **Account**, then **Two-factor authentication**.

### Turn it on

1. Click **Turn on** and enter your password.
2. Scan the QR code with an authenticator app (for example 1Password, Authy, or Google Authenticator). If the camera does not work, type the key by hand.
3. Enter the 6-digit code from the app. 2FA is on only after this step.
4. Save the 10 backup codes. Zerodot shows them one time.

### Sign in

1. Enter email and password.
2. Enter the 6-digit code from the app.

Lost the phone? Click **Use a backup code** and enter one code. Each backup code works one time.

### Manage it

- **New backup codes:** enter your password. The old codes stop working.
- **Turn it off:** enter your password.

### How it works

- Zerodot uses the Better Auth `twoFactor` plugin. The code is a standard TOTP code (6 digits, 30 seconds).
- The secret and the backup codes are encrypted in the table `two_factor`. The table `user` holds only the flag `two_factor_enabled`.
- **Do not change `BETTER_AUTH_SECRET`.** The key for the secrets comes from it. After a change, no TOTP secret and no backup code can be read. All users with 2FA are locked out until an admin resets them (see below).
- A TOTP code can be used again inside its 30-second window.
- API keys and the MCP server do not ask for 2FA. They use the API key only. Keys that a user made before 2FA stay valid. Delete a key in the project settings to stop it.
- Passkeys are a strong sign-in method on their own. A passkey sign-in does not ask for a TOTP code.
- There is no email provider. If a user loses the phone and all backup codes, an admin must remove the `two_factor` row of that user and set `user.two_factor_enabled` to `false` in the database.

## Brute-force limits

- **Per IP address:** sign-in, sign-up, and password change allow 3 calls in 10 seconds. The 2FA routes allow 3 calls in 10 seconds too. The limit is on in all modes except development.
- **Per account:** after 10 wrong 2FA codes in a row, the account is locked for 15 minutes.
- **Counters are in Valkey.** All web and API processes share them.
- **Client address:** the API app sets the address of the client on each request and drops any value from the caller.
  - `ZERODOT_TRUST_PROXY=false`: it uses the address of the connection. Behind a proxy, all users then share one counter.
  - `ZERODOT_TRUST_PROXY=true`: it reads `X-Forwarded-For` from the right and takes the first public address. Use this only when a proxy that you control sets the header. The Docker setup and the install script do this. The `Caddyfile` of the Docker setup trusts proxies in private address ranges.

## Other checks

- **Same error for a wrong email and a wrong password.** The sign-in form does not show which one is wrong.
- **Password length:** 8 characters at least (128 at most).
- **Password change:** all other sessions are signed out.
- **Cookies:** the session cookie is `HttpOnly` and `SameSite=Lax`. It gets the `Secure` flag and the `__Secure-` prefix when `ZERODOT_BASE_URL` starts with `https://`.
- **Sign-up:** Zerodot does not verify email addresses yet, because it has no email provider. Sign-up answers "user already exists" for a known email. Turn public sign-up off (`ZERODOT_SIGNUP_DISABLED=true`) on a private server.
