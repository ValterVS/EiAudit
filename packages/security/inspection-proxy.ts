import { once } from "node:events";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { createServer as createTlsServer } from "node:https";
import { connect } from "node:net";
import type { Duplex } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { TLSSocket } from "node:tls";
import { EgressError, type Destination } from "./destination.ts";
import { createEgressBudget, listenPrivateGateway, redirectTarget } from "./gateway.ts";
import { streamPinned } from "./pinned-http.ts";

type Site = { hostname: string; cert: Buffer; key: Buffer };
type Policy = {
  sites: readonly Site[];
  upstreamCa?: Buffer;
  authorize: (input: string, usage: "document" | "resource", signal: AbortSignal) => Promise<Destination>;
};

function deny(response: ServerResponse) {
  if (response.headersSent) response.destroy();
  else if (!response.destroyed) response.writeHead(403, { "Content-Length": "0", Connection: "close" }).end();
}

export async function serveInspectionProxy(socketPath: string, policy: Policy) {
  const budget = createEgressBudget();
  const ports = new Map<string, number>();
  const peers = new Set<Duplex>();
  const endpoints: ReturnType<typeof createTlsServer>[] = [];
  let redirects = 0;
  let tunnels = 0;

  async function exchange(site: Site, request: IncomingMessage, response: ServerResponse) {
    const abort = new AbortController();
    response.on("close", () => abort.abort());
    try {
      const { method, url, headers } = request;
      if ((request.socket as TLSSocket).servername !== site.hostname ||
        request.headersDistinct.host?.length !== 1 || headers.host !== site.hostname ||
        (method !== "GET" && method !== "HEAD") || !url?.startsWith("/") ||
        url.startsWith("//") || /[?#\\\s\p{Cc}]/u.test(url) || headers.upgrade !== undefined ||
        headers["transfer-encoding"] !== undefined ||
        (headers["content-length"] !== undefined && headers["content-length"] !== "0")) {
        throw new EgressError("PROTOCOL");
      }
      const origin = `https://${site.hostname}`;
      const input = origin + url;
      if (new URL(input).href !== input) throw new EgressError("PROTOCOL");
      const navigation = headers["sec-fetch-mode"] === "navigate";
      if (navigation && headers["sec-fetch-dest"] !== "document") throw new EgressError("PROTOCOL");
      const usage = navigation || headers["sec-fetch-dest"] === "document" ? "document" : "resource";
      await budget.run(method, abort.signal, async (meter, signal) => {
        const destination = await policy.authorize(input, usage, signal);
        if (destination.url.href !== input || destination.hostname !== site.hostname) throw new EgressError("DESTINATION");
        await streamPinned(destination, method, meter, signal, async (status, headers, chunks) => {
          const next = redirectTarget(input, { status, headers });
          if (next) {
            if (++redirects > 8 || !ports.has(new URL(next).hostname) || !next.startsWith("https://")) throw new EgressError("REDIRECT");
            await policy.authorize(next, usage, signal);
            headers.location = next;
          }
          const csp = [headers["content-security-policy"], "form-action 'none'; frame-src 'none'; object-src 'none'"]
            .filter((part): part is string => Boolean(part));
          // Other origin headers are retained. A second CSP applies independently of the site's own policy.
          delete headers["content-security-policy"];
          response.setHeader("Content-Security-Policy", csp);
          response.writeHead(status, { ...headers, Connection: "close" });
          await pipeline(chunks, response, { signal });
        }, policy.upstreamCa);
      });
    } catch {
      deny(response);
    }
  }

  const stop = () => {
    for (const peer of peers) peer.destroy();
    for (const endpoint of endpoints) {
      endpoint.close();
      endpoint.closeAllConnections();
    }
  };
  budget.expire.addEventListener("abort", stop, { once: true });
  try {
    for (const site of policy.sites) {
      if (ports.has(site.hostname) || !/^[a-z0-9]+(?:[.-][a-z0-9]+)+$/.test(site.hostname)) throw new EgressError("DESTINATION");
      const endpoint = createTlsServer({
        key: site.key, cert: site.cert, minVersion: "TLSv1.2", ALPNProtocols: ["http/1.1"],
        handshakeTimeout: 3_000, requestTimeout: 3_000, headersTimeout: 2_000, maxHeaderSize: 8192,
      }, (request, response) => void exchange(site, request, response));
      endpoint.maxRequestsPerSocket = 1;
      endpoint.setTimeout(8_000, (peer) => peer.destroy());
      endpoint.on("connect", (_, peer) => peer.destroy());
      endpoint.on("upgrade", (_, peer) => peer.destroy());
      endpoints.push(endpoint);
      endpoint.listen(0, "127.0.0.1");
      await once(endpoint, "listening");
      const address = endpoint.address();
      if (!address || typeof address === "string") throw new EgressError("UPSTREAM");
      ports.set(site.hostname, address.port);
    }
    const front = createServer({ headersTimeout: 2000, requestTimeout: 3000 }, (request, response) => {
      if (request.method !== "GET" || request.url !== "/counts" || request.headers.host !== "localhost") {
        deny(response);
        return;
      }
      response.setHeader("Content-Type", "application/json");
      response.end(JSON.stringify(budget.counts()));
    });
    const listener = await listenPrivateGateway(front, socketPath, budget.expire, (request, client, head) => {
      client.on("error", () => client.destroy());
      const authority = request.url;
      const hostname = authority?.endsWith(":443") ? authority.slice(0, -4) : undefined;
      const port = hostname ? ports.get(hostname) : undefined;
      if (!port || request.headersDistinct.host?.length !== 1 || request.headers.host !== authority ||
        request.headers["content-length"] !== undefined || request.headers["transfer-encoding"] !== undefined ||
        peers.size >= 24 || tunnels >= 96 || head.length > 8192 || budget.expire.aborted) {
        client.end("HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
        return;
      }
      tunnels++;
      const local = connect({ host: "127.0.0.1", port });
      peers.add(client);
      peers.add(local);
      local.setTimeout(8_000, () => local.destroy());
      const close = () => { client.destroy(); local.destroy(); };
      client.once("error", close).once("close", () => { peers.delete(client); close(); });
      local.once("error", close).once("close", () => { peers.delete(local); close(); });
      local.once("connect", () => {
        client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
        if (head.length) local.write(head);
        client.pipe(local).pipe(client);
      });
    });
    return { close: async () => {
      budget.expire.removeEventListener("abort", stop);
      stop();
      await listener.close();
    } };
  } catch (error) {
    stop();
    budget.expire.removeEventListener("abort", stop);
    throw error;
  }
}
