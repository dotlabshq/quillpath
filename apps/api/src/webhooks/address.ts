// Which addresses a webhook may reach (SSRF). Outside dev mode a webhook URL
// must be https and must not name or resolve to a private, loopback,
// link-local, shared, documentation, multicast or reserved address. The check
// runs when a webhook is saved and again on every connection (sender.ts), so a
// name that later resolves inward is refused at delivery too.

import { BlockList, isIP } from "node:net";

const blocked = new BlockList();
for (const [net, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
] as const)
  blocked.addSubnet(net, prefix, "ipv4");
for (const [net, prefix] of [
  ["::", 128],
  ["::1", 128],
  ["64:ff9b::", 96],
  ["100::", 64],
  ["2001:db8::", 32],
  ["fc00::", 7],
  ["fe80::", 10],
  ["ff00::", 8],
] as const)
  blocked.addSubnet(net, prefix, "ipv6");

/** True for an address a webhook must not reach. Unparseable input counts as private. */
export function isPrivateAddress(address: string): boolean {
  const a = address.replace(/^\[|\]$/g, "");
  const v = isIP(a);
  if (v === 4) return blocked.check(a, "ipv4");
  if (v === 6) {
    // IPv4-mapped (::ffff:a.b.c.d or ::ffff:hhhh:hhhh): judge the IPv4 address.
    const mapped = /^::ffff:(?:0:)?(.+)$/i.exec(a)?.[1];
    if (mapped) {
      if (isIP(mapped) === 4) return blocked.check(mapped, "ipv4");
      const m = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i.exec(mapped);
      if (m) {
        const n = (parseInt(m[1]!, 16) << 16) | parseInt(m[2]!, 16);
        const v4 = [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join(".");
        return blocked.check(v4, "ipv4");
      }
      return true;
    }
    return blocked.check(a, "ipv6");
  }
  return true;
}

const LOCAL_NAMES = /(^|\.)(localhost|local|internal|localdomain|home\.arpa)$/i;

export type Resolve = (host: string) => Promise<{ address: string }[]>;

/**
 * The URL policy for saving a webhook. `allowLocal` (dev mode, or WEBHOOKS_ALLOW_LOCAL outside
 * production) lets http and private addresses through, for a receiver on this machine.
 */
export function webhookUrlCheck(options: { allowLocal: boolean; resolve: Resolve }) {
  return async (raw: string): Promise<string | null> => {
    let u: URL;
    try {
      u = new URL(raw);
    } catch {
      return "not a URL";
    }
    if (u.protocol !== "https:" && u.protocol !== "http:") return "http(s) only";
    if (u.username || u.password) return "credentials in the URL are not allowed";
    if (options.allowLocal) return null;
    if (u.protocol !== "https:") return "https is required";
    const host = u.hostname.replace(/^\[|\]$/g, "");
    if (isIP(host)) return isPrivateAddress(host) ? "a private or loopback address" : null;
    if (LOCAL_NAMES.test(host) || !host.includes(".")) return "a private or loopback address";
    let addresses: { address: string }[];
    try {
      addresses = await options.resolve(host);
    } catch {
      return "the host does not resolve";
    }
    if (addresses.length === 0) return "the host does not resolve";
    if (addresses.some((a) => isPrivateAddress(a.address))) return "a private or loopback address";
    return null;
  };
}
