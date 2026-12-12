import { Resolver } from "node:dns/promises";
import { isIP } from "node:net";
import ipaddr from "ipaddr.js";
import { isPublicIp, validateAuditUrl } from "./url.ts";

const errorCodes = ["DESTINATION", "DNS", "PEER", "TIMEOUT", "BUDGET", "UPSTREAM", "REDIRECT", "PROTOCOL"] as const;
type EgressCode = typeof errorCodes[number];

export function isEgressCode(value: unknown): value is EgressCode {
  return errorCodes.some((code) => code === value);
}

export class EgressError extends Error {
  constructor(code: EgressCode) {
    super(code);
    this.name = "EgressError";
  }
}

export type ResolveHost = (name: string, signal: AbortSignal) => Promise<readonly string[]>;
export type Destination = {
  url: URL;
  hostname: string;
  address: string;
  family: 4 | 6;
  port: 80 | 443;
};

export function parseDestination(input: string) {
  const normalized = validateAuditUrl(input);
  if (!normalized.ok) throw new EgressError("DESTINATION");
  return new URL(normalized.url);
}

export async function resolveDestination(input: string, resolve: ResolveHost, signal: AbortSignal): Promise<Destination> {
  const url = parseDestination(input);
  const hostname = url.hostname.replace(/^\[|\]$/g, "");
  signal.throwIfAborted();
  const addresses = isIP(hostname) ? [hostname] : await resolve(hostname, signal);
  signal.throwIfAborted();
  if (addresses.length === 0 || addresses.length > 32) throw new EgressError("DNS");
  if (!addresses.every((address) => isIP(address) !== 0 && isPublicIp(address))) {
    throw new EgressError("DESTINATION");
  }
  return {
    url, hostname, address: addresses[0], family: isIP(addresses[0]) === 6 ? 6 : 4,
    port: url.protocol === "https:" ? 443 : 80,
  };
}

export function verifyPeer(expected: Pick<Destination, "address" | "port">, address?: string, port?: number) {
  // Mapped IPv4 is accepted only as a kernel representation of the exact pinned peer.
  if (port !== expected.port || !address || !isIP(address) ||
    ipaddr.process(address).toString() !== ipaddr.process(expected.address).toString()) {
    throw new EgressError("PEER");
  }
}

export function controlledResolver(servers: readonly string[]): ResolveHost {
  if (servers.length === 0 || servers.length > 3 ||
    !servers.every((server) => isIP(server) && isPublicIp(server))) {
    throw new EgressError("DNS");
  }
  return async (name, signal) => {
    signal.throwIfAborted();
    const resolver = new Resolver({ timeout: 1_500, tries: 1 });
    resolver.setServers([...servers]);
    const abort = () => resolver.cancel();
    signal.addEventListener("abort", abort, { once: true });
    try {
      const query = <T>(result: Promise<T[]>) => result.catch((error: NodeJS.ErrnoException) => {
        if (error.code === "ENODATA") return [];
        throw new EgressError("DNS");
      });
      // Absolute DNS name, separate queries, and no fallback through the OS search path.
      const [ipv4, ipv6] = await Promise.all([
        query(resolver.resolve4(`${name}.`)),
        query(resolver.resolve6(`${name}.`)),
      ]);
      return [...ipv4, ...ipv6];
    } finally {
      signal.removeEventListener("abort", abort);
      resolver.cancel();
    }
  };
}
