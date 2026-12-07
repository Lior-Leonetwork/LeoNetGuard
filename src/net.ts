import { lookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";

// Link-local ranges and the named cloud metadata endpoints (AWS IPv6, Alibaba, Azure, GCP IPv6).
// Loopback and private ranges are deliberately allowed: local MCP servers are normal.
const blocked = new BlockList();
blocked.addSubnet("169.254.0.0", 16, "ipv4");
blocked.addSubnet("fe80::", 10, "ipv6");
blocked.addAddress("fd00:ec2::254", "ipv6");
blocked.addAddress("100.100.100.200", "ipv4");
blocked.addAddress("168.63.129.16", "ipv4"); // Azure metadata / wireserver
blocked.addAddress("fd20:ce::254", "ipv6"); // GCP IPv6 metadata

export function isBlockedAddress(address: string): boolean {
  let addr = address;
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(addr);
  if (mapped) addr = mapped[1]!;
  const family = isIP(addr);
  if (family === 0) return false;
  return blocked.check(addr, family === 6 ? "ipv6" : "ipv4");
}

export type Resolver = (hostname: string) => Promise<string[]>;

const dnsResolve: Resolver = async (hostname) => (await lookup(hostname, { all: true })).map((r) => r.address);

/**
 * Throw if a remote MCP URL points at a link-local or cloud-metadata address.
 * The transport resolves the name again when it connects, so a DNS-rebinding window remains.
 */
export async function assertSafeDestination(url: string, resolve: Resolver = dnsResolve): Promise<void> {
  const hostname = new URL(url).hostname.replace(/^\[|\]$/g, "");
  const addresses = isIP(hostname) ? [hostname] : await resolve(hostname);
  const bad = addresses.find(isBlockedAddress);
  if (bad) {
    throw new Error(`Connection blocked: ${hostname} resolves to link-local or cloud-metadata address ${bad}`);
  }
}
