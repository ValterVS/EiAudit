import { Agent, request, type IncomingHttpHeaders } from "node:http";
import { connect, isIP, type Socket } from "node:net";
import { checkServerIdentity, connect as connectTls, type TLSSocket } from "node:tls";
import { once } from "node:events";
import { EgressError, verifyPeer, type Destination } from "./destination.ts";

export type SafeMethod = "GET" | "HEAD";
export type Meter = (bytes: number) => void;
export type UpstreamResponse = {
  status: number;
  headers: Record<string, string>;
  body: Buffer;
};
export type RequestPinned = (
  destination: Destination, method: SafeMethod, meter: Meter, signal: AbortSignal,
) => Promise<UpstreamResponse>;

const keptHeaders = [
  "location", "content-type", "content-security-policy", "content-security-policy-report-only",
  "x-content-type-options", "x-frame-options", "strict-transport-security", "permissions-policy",
  "referrer-policy", "x-robots-tag", "cross-origin-resource-policy", "cross-origin-opener-policy",
  "cross-origin-embedder-policy", "access-control-allow-origin", "content-length",
  "cache-control", "etag", "last-modified", "vary",
];

function responseMetadata(headers: IncomingHttpHeaders) {
  const result: Record<string, string> = {};
  for (const name of keptHeaders) {
    const value = headers[name];
    if (typeof value === "string") result[name] = value;
  }
  return result;
}

export async function streamPinned<T>(
  destination: Destination, method: SafeMethod, meter: Meter, signal: AbortSignal,
  consume: (status: number, headers: Record<string, string>, chunks: AsyncIterable<Buffer>) => Promise<T>,
  ca?: Buffer,
): Promise<T> {
  signal.throwIfAborted();
  if (isIP(destination.address) !== destination.family) throw new EgressError("DESTINATION");
  const tcp = connect({ host: destination.address, port: destination.port, family: destination.family, signal });
  let tls: TLSSocket | undefined;
  const stop = () => tcp.destroy();
  signal.addEventListener("abort", stop, { once: true });
  const agent = new Agent({ keepAlive: false, maxSockets: 1 });

  try {
    await once(tcp, "connect", { signal });
    // Verify before transmitting TLS handshake, Host, path, or any HTTP data.
    verifyPeer(destination, tcp.remoteAddress, tcp.remotePort);
    if (destination.url.protocol === "https:") {
      tls = connectTls({
        socket: tcp,
        servername: isIP(destination.hostname) ? undefined : destination.hostname,
        rejectUnauthorized: true,
        ...(ca ? { ca } : {}),
        checkServerIdentity: (_name, certificate) => checkServerIdentity(destination.hostname, certificate),
        ALPNProtocols: ["http/1.1"],
      });
      await once(tls, "secureConnect", { signal });
      if (!tls.authorized) throw new EgressError("UPSTREAM");
    }
    agent.createConnection = (): Socket => tls ?? tcp;
    const outgoing = request({
      hostname: destination.hostname,
      port: destination.port,
      path: destination.url.pathname + destination.url.search,
      method,
      signal,
      agent,
      maxHeaderSize: 16 * 1024,
      headers: {
        Host: destination.url.host,
        Connection: "close",
        "Accept-Encoding": "identity",
        "User-Agent": "EiAudit/egress",
      },
    });
    // Await the response with an error listener in place before writing.
    const incoming = once(outgoing, "response", { signal });
    outgoing.end();
    const [response] = await incoming as [import("node:http").IncomingMessage];
    const status = response.statusCode ?? 0;
    if (status < 200 || status > 599 ||
      (response.headers["content-encoding"] && response.headers["content-encoding"] !== "identity")) {
      throw new EgressError("UPSTREAM");
    }
    const headers = responseMetadata(response.headers);
    // Account for received headers as well as application data, including later-rejected bodies.
    meter(response.rawHeaders.reduce((size, value) => size + Buffer.byteLength(value) + 2, 16));
    async function* measuredBody() {
      for await (const chunk of response) {
        const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        meter(bytes.length);
        yield bytes;
      }
    }
    return await consume(status, headers, measuredBody());
  } finally {
    agent.destroy();
    tls?.destroy();
    tcp.destroy();
    signal.removeEventListener("abort", stop);
  }
}

export const requestPinned: RequestPinned = (destination, method, meter, signal) =>
  streamPinned(destination, method, meter, signal, async (status, headers, chunks) => {
    const body: Buffer[] = [];
    for await (const chunk of chunks) body.push(chunk);
    return { status, headers, body: Buffer.concat(body) };
  });
