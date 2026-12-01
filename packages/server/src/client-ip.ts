// SPDX-License-Identifier: AGPL-3.0-only
import { isIP } from "node:net";

/** The API app sets this header on every request. The auth rate limit reads the client address from it. */
export const CLIENT_IP_HEADER = "x-zerodot-client-ip";

/** True for loopback, private, and link-local addresses. A proxy of ours has such an address. */
export function isPrivateAddress(address: string): boolean {
  const ip = address.toLowerCase().replace(/^::ffff:/, "");
  if (isIP(ip) === 4) {
    const [a = 0, b = 0] = ip.split(".").map(Number);
    return (
      a === 10 ||
      a === 127 ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 169 && b === 254)
    );
  }
  return ip === "::1" || ip.startsWith("fc") || ip.startsWith("fd") || ip.startsWith("fe80:");
}

/**
 * The address of the client. Without a trusted proxy it is the socket address, because every
 * header can be forged. Behind a trusted proxy it is the first public address in
 * `X-Forwarded-For`, read from the right. Each proxy of ours adds the address that it saw, so
 * the first public address from the right is the real client. Values to the left can be forged.
 */
export function trustedClientIp(
  forwardedFor: string | null,
  socketAddress: string | undefined,
  trustProxy: boolean,
): string | null {
  if (!trustProxy) return socketAddress ?? null;
  const chain = (forwardedFor ?? "")
    .split(",")
    .map((part) => part.trim())
    .filter((part) => isIP(part) !== 0);
  for (let i = chain.length - 1; i >= 0; i--) {
    const address = chain[i];
    if (address && !isPrivateAddress(address)) return address;
  }
  // Every hop is private: a user on the same network. Use the address nearest to us.
  return chain[chain.length - 1] ?? socketAddress ?? null;
}
