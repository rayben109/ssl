import net from "node:net"

/**
 * SSRF protection: addresses the server must never connect to on behalf of a
 * user-supplied hostname (loopback, RFC1918, link-local/cloud metadata,
 * carrier-grade NAT, multicast, reserved, unique-local IPv6, ...).
 */
const blocked = new net.BlockList()

const IPV4_BLOCKS: [string, number][] = [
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
]
const IPV6_BLOCKS: [string, number][] = [
  ["::", 128],
  ["::1", 128],
  ["64:ff9b::", 96], // NAT64 can map to internal IPv4
  ["100::", 64],
  ["2001:db8::", 32],
  ["fc00::", 7],
  ["fe80::", 10],
  ["ff00::", 8],
]
for (const [addr, prefix] of IPV4_BLOCKS) blocked.addSubnet(addr, prefix, "ipv4")
for (const [addr, prefix] of IPV6_BLOCKS) blocked.addSubnet(addr, prefix, "ipv6")

export function isPublicAddress(address: string): boolean {
  const family = net.isIP(address)
  if (family === 0) return false
  // Unwrap IPv4-mapped IPv6 (::ffff:10.0.0.1)
  const mapped = address.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i)
  if (mapped) return !blocked.check(mapped[1], "ipv4")
  return !blocked.check(address, family === 6 ? "ipv6" : "ipv4")
}

export type AddressPolicy = (address: string) => boolean
