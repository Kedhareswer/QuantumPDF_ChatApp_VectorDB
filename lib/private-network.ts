/**
 * Server-only check that a user-supplied URL points at the public internet.
 *
 * The vector route connects to whatever Weaviate URL the caller enters. On a
 * shared host that would let anyone probe the host's own network, so private
 * addresses are refused there. A self-hosted copy keeps access to localhost,
 * where people run Weaviate in Docker.
 */
import { lookup } from "node:dns/promises"
import { BlockList, isIP } from "node:net"

const blocked = new BlockList()
for (const [net, prefix] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16],
  ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["224.0.0.0", 3],
] as const) blocked.addSubnet(net, prefix, "ipv4")
for (const [net, prefix] of [["::", 128], ["::1", 128], ["64:ff9b::", 96], ["fc00::", 7], ["fe80::", 10], ["ff00::", 8]] as const) {
  blocked.addSubnet(net, prefix, "ipv6")
}

export function isPrivateAddress(ip: string): boolean {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip)?.[1]
  const address = mapped ?? ip
  const family = isIP(address)
  if (family === 0) return true
  return blocked.check(address, family === 6 ? "ipv6" : "ipv4")
}

export function mustBlockPrivateNetwork(): boolean {
  return !!process.env.VERCEL || process.env.BLOCK_PRIVATE_NETWORK === "true"
}

/** Throws a user-readable error when `url` is malformed or resolves to a private address. */
export async function assertPublicUrl(url: string): Promise<void> {
  let parsed: URL
  try {
    parsed = new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`)
  } catch {
    throw new Error("The database URL is not valid")
  }
  if (parsed.username || parsed.password) throw new Error("The database URL must not contain a username or password")
  const host = parsed.hostname.replace(/^\[|\]$/g, "")
  const addresses = isIP(host)
    ? [host]
    : await lookup(host, { all: true }).then(
        (found) => found.map((entry) => entry.address),
        () => {
          throw new Error(`Could not find the server "${host}"`)
        },
      )
  if (addresses.length === 0 || addresses.some(isPrivateAddress)) {
    throw new Error("This hosted app can't reach a database on localhost or a private network. Use a public URL, or run the app yourself.")
  }
}
