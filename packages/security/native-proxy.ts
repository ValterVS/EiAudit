import { createServer } from "node:http";
import { pipeline } from "node:stream/promises";
import { EgressError, parseDestination, resolveDestination, type Destination, type ResolveHost } from "./destination.ts";
import { createEgressBudget, listenPrivateGateway, redirectTarget } from "./gateway.ts";
import { streamPinned } from "./pinned-http.ts";

type ProxyPolicy = {
  authorize: (url: string, signal: AbortSignal) => Promise<Destination>;
  redirect: typeof redirectTarget;
};

export function publicHttpPolicy(resolve: ResolveHost): ProxyPolicy {
  return {
    async authorize(input, signal) {
      if (parseDestination(input).protocol !== "http:") throw new EgressError("PROTOCOL");
      return resolveDestination(input, resolve, signal);
    },
    redirect(input, response) {
      const target = redirectTarget(input, response);
      if (target && new URL(target).protocol !== "http:") throw new EgressError("PROTOCOL");
      return target;
    },
  };
}

/** Browser-native HTTP over a private Unix socket. CONNECT and upgrades are refused. */
export async function serveNativeProxy(socket: string, policy: ProxyPolicy) {
  const budget = createEgressBudget();
  let redirects = 0;
  const server = createServer({ requestTimeout: 3_000, headersTimeout: 2_000, maxHeaderSize: 8192 }, async (req, res) => {
    const abort = new AbortController();
    res.on("close", () => abort.abort());
    try {
      if (req.method === "GET" && req.url === "/counts" && req.headers.host === "localhost") {
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify(budget.counts()));
        return;
      }
      const method = req.method;
      const input = req.url;
      if ((method !== "GET" && method !== "HEAD") || !input?.startsWith("http://") ||
        req.headers["transfer-encoding"] !== undefined ||
        (req.headers["content-length"] !== undefined && req.headers["content-length"] !== "0")) {
        throw new EgressError("PROTOCOL");
      }
      await budget.run(method, abort.signal, async (meter, signal) => {
        const destination = await policy.authorize(input, signal);
        if (destination.url.protocol !== "http:" || req.headers.host !== destination.url.host) throw new EgressError("PROTOCOL");
        await streamPinned(destination, method, meter, signal, async (status, headers, chunks) => {
          const redirect = policy.redirect(destination.url.href, { status, headers });
          if (redirect) {
            if (++redirects > 5) throw new EgressError("REDIRECT");
            headers.location = redirect;
          }
          res.writeHead(status, headers);
          await pipeline(chunks, res, { signal });
        });
      });
    } catch {
      if (res.headersSent) res.destroy();
      else if (!res.destroyed) res.writeHead(403, { "Content-Length": "0" }).end();
    }
  });
  const listener = await listenPrivateGateway(server, socket, budget.expire);
  return { ...listener, counts: budget.counts };
}
