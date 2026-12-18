import { createServer, request, type IncomingMessage } from "node:http";
import { chmod, lstat } from "node:fs/promises";
import { dirname, isAbsolute } from "node:path";
import { once } from "node:events";
import { EgressError, isEgressCode, parseDestination, resolveDestination, type ResolveHost } from "./destination.ts";
import { requestPinned, type Meter, type RequestPinned, type SafeMethod, type UpstreamResponse } from "./pinned-http.ts";

const budgets = { requests: 120, concurrent: 6, bytes: 16 * 1024 * 1024, response: 2 * 1024 * 1024, milliseconds: 120_000, requestMs: 8_000 };
export type EgressLimits = typeof budgets;
export type Exchange = (input: string, method: SafeMethod, signal: AbortSignal) => Promise<UpstreamResponse>;
const redirectCodes = new Set([301, 302, 303, 307, 308]);

export function redirectTarget(current: string, response: Pick<UpstreamResponse, "status" | "headers">) {
  if (!redirectCodes.has(response.status)) return;
  const location = response.headers.location;
  // Check raw input before WHATWG can remove controls or canonicalize backslashes.
  if (!location || /[\\\s\p{Cc}]/u.test(location)) throw new EgressError("REDIRECT");
  if (/^(?:[a-z][a-z0-9+.-]*:)?\/\/[^/?#]*@/i.test(location)) throw new EgressError("DESTINATION");
  const target = URL.parse(location, current);
  if (!target) throw new EgressError("REDIRECT");
  return parseDestination(target.href).href;
}

export function createEgressBudget(caps = budgets) {
  const limits = Object.fromEntries(Object.entries(budgets).map(([name, hard]) => {
    const value = caps[name as keyof EgressLimits];
    if (!Number.isSafeInteger(value) || value <= 0 || value > hard) throw new EgressError("BUDGET");
    return [name, value];
  })) as EgressLimits;
  const lifetime = AbortSignal.timeout(limits.milliseconds);
  const spent = new AbortController();
  let active = 0;
  let requests = 0;
  let bytes = 0;

  const run = async <T>(
    method: SafeMethod, client: AbortSignal, send: (meter: Meter, signal: AbortSignal) => Promise<T>,
  ): Promise<T> => {
    if (method !== "GET" && method !== "HEAD") throw new EgressError("PROTOCOL");
    if (lifetime.aborted || client.aborted) throw new EgressError("TIMEOUT");
    if (spent.signal.aborted || requests >= limits.requests || active >= limits.concurrent) throw new EgressError("BUDGET");
    requests++;
    active++;
    let responseBytes = 0;
    const signal = AbortSignal.any([client, spent.signal, lifetime, AbortSignal.timeout(limits.requestMs)]);
    try {
      const response = await send((count) => {
        responseBytes += count;
        bytes += count;
        if (bytes > limits.bytes) spent.abort();
        if (spent.signal.aborted || responseBytes > limits.response) throw new EgressError("BUDGET");
      }, signal);
      signal.throwIfAborted();
      return response;
    } catch (error) {
      if (spent.signal.aborted) throw new EgressError("BUDGET");
      if (signal.aborted) throw new EgressError("TIMEOUT");
      throw error;
    } finally {
      active--;
    }
  };
  return { run, expire: lifetime, counts: () => ({ requests, bytes }) };
}

export function createEgressSession(resolve: ResolveHost, send: RequestPinned = requestPinned, caps = budgets) {
  const budget = createEgressBudget(caps);
  const exchange: Exchange = (input, method, client) => budget.run(method, client, async (meter, signal) => {
    const destination = await resolveDestination(input, resolve, signal);
    const response = await send(destination, method, meter, signal);
    const redirect = redirectTarget(destination.url.href, response);
    if (redirect) response.headers.location = redirect;
    return response;
  });
  return { exchange, expire: budget.expire, counts: budget.counts };
}

async function readMessage(message: IncomingMessage, limit: number) {
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of message) {
    bytes += chunk.length;
    if (bytes > limit) throw new EgressError("BUDGET");
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
}

type Message = { url: string; method: SafeMethod };
function isRequest(value: unknown): value is Message {
  return Boolean(value && typeof value === "object" && "url" in value && "method" in value &&
    typeof value.url === "string" && value.url.length <= 2048 && (value.method === "GET" || value.method === "HEAD"));
}

/** One private listener and budget per audit. It accepts a socket path, never a TCP bind. */
export async function serveEgress(socketPath: string, session: ReturnType<typeof createEgressSession>) {
  const server = createServer({ requestTimeout: 3_000, headersTimeout: 2_000, maxHeaderSize: 4096 }, async (req, res) => {
    const client = new AbortController();
    // A slow local client must not retain a slot until the whole audit expires.
    req.setTimeout(3_000, () => req.destroy());
    res.on("close", () => client.abort());
    try {
      if (req.method !== "POST" || req.url !== "/exchange") throw new EgressError("PROTOCOL");
      const message = await readMessage(req, 4096);
      req.setTimeout(0);
      if (!isRequest(message)) throw new EgressError("PROTOCOL");
      const result = await session.exchange(message.url, message.method, client.signal);
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ ...result, body: result.body.toString("base64") }));
    } catch (error) {
      if (res.destroyed) return;
      res.writeHead(400, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: error instanceof EgressError ? error.message : "UPSTREAM" }));
    }
  });
  return listenPrivateGateway(server, socketPath, session.expire);
}

export async function listenPrivateGateway(
  server: import("node:http").Server, socketPath: string, expire: AbortSignal,
  onConnect: (request: IncomingMessage, socket: import("node:stream").Duplex, head: Buffer) => void = (_, socket) => { socket.destroy(); },
) {
  if (expire.aborted) throw new EgressError("TIMEOUT");
  if (!isAbsolute(socketPath) || socketPath.includes("\0")) throw new EgressError("PROTOCOL");
  const directory = await lstat(dirname(socketPath));
  if (!directory.isDirectory() || directory.uid !== process.getuid?.() || (directory.mode & 0o077) !== 0) {
    throw new EgressError("PROTOCOL");
  }
  server.maxConnections = 12;
  server.maxRequestsPerSocket = 1;
  server.on("connect", onConnect);
  server.on("upgrade", (_, socket) => socket.destroy());
  const stop = () => { server.close(); server.closeAllConnections(); };
  server.listen(socketPath);
  await once(server, "listening");
  try {
    await chmod(socketPath, 0o600);
  } catch (error) {
    stop();
    throw error;
  }
  expire.addEventListener("abort", stop, { once: true });
  if (expire.aborted) stop();
  return {
    close: async () => {
      expire.removeEventListener("abort", stop);
      if (!server.listening) return;
      const closed = once(server, "close");
      stop();
      await closed;
    },
  };
}

export function unixExchange(socketPath: string): Exchange {
  return async (url, method, signal) => {
    const body = JSON.stringify({ url, method });
    const req = request({
      socketPath, path: "/exchange", method: "POST", agent: false,
      signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
      headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body), Connection: "close" },
    });
    const incoming = once(req, "response");
    req.end(body);
    const [res] = await incoming as [IncomingMessage];
    const payload = await readMessage(res, 3 * 1024 * 1024);
    if (res.statusCode === 400 && payload && typeof payload === "object" && "error" in payload && isEgressCode(payload.error)) {
      throw new EgressError(payload.error);
    }
    if (res.statusCode !== 200 || !payload || typeof payload !== "object" ||
      !("status" in payload) || typeof payload.status !== "number" ||
      !("headers" in payload) || !payload.headers || typeof payload.headers !== "object" ||
      !Object.values(payload.headers).every((value) => typeof value === "string") ||
      !("body" in payload) || typeof payload.body !== "string") {
      throw new EgressError("UPSTREAM");
    }
    return { status: payload.status, headers: payload.headers as Record<string, string>, body: Buffer.from(payload.body, "base64") };
  };
}

export async function fetchDocument(input: string, exchange: Exchange, signal: AbortSignal, method: SafeMethod = "GET") {
  const requestedUrl = parseDestination(input).href;
  let current = requestedUrl;
  const visited = new Set<string>();
  for (let redirects = 0; redirects <= 5; redirects++) {
    if (visited.has(current)) throw new EgressError("REDIRECT");
    visited.add(current);
    const response = await exchange(current, method, signal);
    const next = redirectTarget(current, response);
    if (!next) return { requestedUrl, finalUrl: current, response };
    current = next;
  }
  throw new EgressError("REDIRECT");
}
