import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { Agent, request } from "node:http";
import { createServer } from "node:https";
import { join } from "node:path";
import { connect } from "node:tls";
import { expect, it } from "vitest";
import { issueLabCertificates } from "../../packages/audit-engine/lab-certificates";
import { EgressError } from "../../packages/security/destination";
import { serveInspectionProxy } from "../../packages/security/inspection-proxy";

const hostname = "fixture.example.org";
const authority = `${hostname}:443`;

it("inspects HTTPS methods, origins and redirects and validates upstream TLS independently", async () => {
  const temporary = await mkdtemp("/tmp/eiaudit-inspection-");
  const socketPath = join(temporary, "gateway.sock");
  const upstream = await issueLabCertificates([hostname]);
  const browser = await issueLabCertificates([hostname]);
  const seen: string[] = [];
  const origin = createServer(upstream.sites[0], (req, res) => {
    seen.push(`${req.method} ${req.url}`);
    if (req.url === "/start") res.writeHead(302, { Location: "/finished" }).end();
    else if (req.url === "/redirect") res.writeHead(302, { Location: "https://unlisted.example.org/" }).end();
    else res.writeHead(200, { "Content-Security-Policy": "default-src 'self'" }).end("fixture");
  }).listen(0, "127.0.0.1");
  await once(origin, "listening");
  const address = origin.address();
  if (!address || typeof address === "string") throw new Error("Expected loopback port");
  const makeGateway = (pathname: string, trust: Buffer) => serveInspectionProxy(pathname, {
    sites: browser.sites, upstreamCa: trust,
    async authorize(input, use) {
      const url = new URL(input);
      if (url.hostname !== hostname || !["/start", "/finished", "/redirect", "/asset"].includes(url.pathname) ||
        (use === "document" && url.pathname === "/asset")) throw new EgressError("DESTINATION");
      return { url, hostname, address: "127.0.0.1", family: 4 as const, port: address.port };
    },
  });
  const gateway = await makeGateway(socketPath, upstream.ca);
  const untrustedPath = join(temporary, "untrusted.sock");
  const untrusted = await makeGateway(untrustedPath, browser.ca);

  async function tunnel(pathname: string, destination = authority) {
    const outgoing = request({
      socketPath: pathname, path: destination, method: "CONNECT", agent: false,
      headers: { Host: destination }, signal: AbortSignal.timeout(3000),
    });
    const answered = once(outgoing, "connect");
    outgoing.end();
    return answered;
  }

  async function fetchInside(path: string, method = "GET", host = hostname, socket = socketPath, certificate: Buffer = browser.ca) {
    const [status, channel] = await tunnel(socket);
    expect(status.statusCode).toBe(200);
    const connection = connect({ socket: channel, servername: hostname, ca: certificate, rejectUnauthorized: true });
    const agent = new Agent({ keepAlive: false });
    agent.createConnection = () => connection;
    try {
      await once(connection, "secureConnect");
      const req = request({
        hostname, path, method, headers: { Host: host, "sec-fetch-mode": "navigate", "sec-fetch-dest": "document" },
        agent, signal: AbortSignal.timeout(3000),
      });
      const replied = once(req, "response");
      req.end();
      const [response] = await replied;
      response.resume();
      await once(response, "end");
      return response;
    } finally {
      agent.destroy();
      connection.destroy();
    }
  }

  try {
    const [denied, channel] = await tunnel(socketPath, "unlisted.example.org:443");
    expect(denied.statusCode).toBe(403);
    channel.destroy();
    expect((await fetchInside("/start")).headers.location).toBe(`https://${hostname}/finished`);
    expect((await fetchInside("/finished")).headersDistinct["content-security-policy"]).toEqual([
      "default-src 'self'", "form-action 'none'; frame-src 'none'; object-src 'none'",
    ]);
    expect((await fetchInside("/finished?fixture=1")).statusCode).toBe(403);
    expect((await fetchInside("/finished", "POST")).statusCode).toBe(403);
    expect((await fetchInside("/finished", "GET", "unlisted.example.org")).statusCode).toBe(403);
    expect((await fetchInside("/asset")).statusCode).toBe(403);
    expect((await fetchInside("/redirect")).statusCode).toBe(403);
    expect((await fetchInside("/start", "GET", hostname, untrustedPath)).statusCode).toBe(403);
    await expect(fetchInside("/start", "GET", hostname, socketPath, upstream.ca)).rejects.toThrow();
    expect(seen).toEqual(["GET /start", "GET /finished", "GET /redirect"]);
  } finally {
    await Promise.all([gateway.close(), untrusted.close()]);
    origin.closeAllConnections();
    await new Promise<void>((resolve) => origin.close(() => resolve()));
    await rm(temporary, { recursive: true, force: true });
  }
}, 15_000);
