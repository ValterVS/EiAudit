import { execFile, execFileSync } from "node:child_process";
import { createServer as serveHttp } from "node:http";
import { createServer as serveHttps } from "node:https";
import { once } from "node:events";
import { chmod, lstat, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TLSSocket } from "node:tls";
import { promisify } from "node:util";
import { expect, it, vi } from "vitest";
import { createEgressSession, serveEgress, unixExchange } from "../../packages/security/gateway";
import { requestPinned } from "../../packages/security/pinned-http";
import type { Destination } from "../../packages/security/destination";

const signal = new AbortController().signal;
// This low-level transport fixture deliberately bypasses DNS policy to use no external network.
// The real gateway only calls the transport after resolveDestination validates all addresses.
function localPeer(port: number, secure = false): Destination {
  const hostname = "lab.example.org";
  return { url: new URL(`${secure ? "https" : "http"}://${hostname}/proof`), hostname, address: "127.0.0.1",
    family: 4, port };
}

it("keeps the Unix socket private and applies DNS policy before the connector", async () => {
  const directory = await mkdtemp(join(tmpdir(), "egress-"));
  const socket = join(directory, "broker.sock");
  const transport = vi.fn(async () => ({ status: 200, headers: { "content-type": "text/plain" }, body: Buffer.from("fixture") }));
  const session = createEgressSession(async (name) => name === "example.org" ? ["8.8.8.8"] : ["127.0.0.1"], transport);
  try {
    await chmod(directory, 0o755);
    await expect(serveEgress(socket, session)).rejects.toThrow("PROTOCOL");
    await chmod(directory, 0o700);
    const gateway = await serveEgress(socket, session);
    try {
      expect((await lstat(socket)).mode & 0o777).toBe(0o600);
      const exchange = unixExchange(socket);
      const response = await exchange("https://example.org/", "GET", signal);
      expect(response.body.toString()).toBe("fixture");
      await expect(exchange("https://private.example.org/", "GET", signal)).rejects.toThrow("DESTINATION");
      expect(transport).toHaveBeenCalledOnce();
    } finally {
      await gateway.close();
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

it("uses a real pinned TCP connection and sends the logical Host", async () => {
  const server = serveHttp((req, res) => {
    res.setHeader("Set-Cookie", "fixture=only");
    res.end(`${req.headers.host}${req.url}`);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("INVALID_TEST_PORT");
    const meter = vi.fn();
    const response = await requestPinned(localPeer(address.port), "GET", meter, signal);
    expect(response.body.toString()).toBe("lab.example.org/proof");
    expect(response.headers).not.toHaveProperty("set-cookie");
    expect(meter).toHaveBeenCalled();
  } finally {
    server.close();
  }
});

it("performs real TLS verification and preserves SNI with a fixture trust root", async () => {
  const directory = await mkdtemp(join(tmpdir(), "egress-tls-"));
  const cert = join(directory, "certificate.pem");
  const key = join(directory, "private.key");
  const launch = promisify(execFile);
  try {
    execFileSync("openssl", [
      "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-subj", "/CN=lab.example.org",
      "-addext", "subjectAltName=DNS:lab.example.org", "-keyout", key, "-out", cert,
    ], { stdio: "ignore" });
    const server = serveHttps({ key: await readFile(key), cert: await readFile(cert) }, (req, res) => {
      res.end(req.socket instanceof TLSSocket ? req.socket.servername || "" : "");
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    try {
      const address = server.address();
      if (!address || typeof address === "string") throw new Error("INVALID_TEST_PORT");
      const destination = localPeer(address.port, true);
      await expect(requestPinned(destination, "GET", () => {}, signal)).rejects.toThrow();
      const script = `
        import { requestPinned } from "./packages/security/pinned-http.ts";
        const [name, port] = process.argv.slice(1);
        const response = await requestPinned({
          url: new URL("https://" + name + "/proof"),
          hostname: name, address: "127.0.0.1", family: 4, port: Number(port)
        }, "GET", () => {}, AbortSignal.timeout(3000));
        process.stdout.write(response.body);
      `;
      const env = { ...process.env, NODE_EXTRA_CA_CERTS: cert };
      const accepted = await launch(process.execPath, ["--input-type=module", "-e", script, destination.hostname, String(address.port)], { env });
      expect(accepted.stdout).toBe(destination.hostname);
      await expect(launch(process.execPath,
        ["--input-type=module", "-e", script, "other.example.org", String(address.port)], { env },
      )).rejects.toThrow(/ERR_TLS_CERT_ALTNAME_INVALID/);
    } finally {
      server.close();
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}, 12_000);


it("terminates a real local connection when body budget or deadline is exceeded", async () => {
  const server = serveHttp((req, res) => {
    res.writeHead(200, { "Content-Type": "text/plain" });
    if (req.method === "GET") res.write(Buffer.alloc(4_096));
    // Intentionally leave the lab response unfinished.
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("INVALID_TEST_PORT");
    const destination = localPeer(address.port);
    await expect(requestPinned(destination, "GET", (bytes) => {
      if (bytes > 512) throw new Error("LAB_BYTE_LIMIT");
    }, AbortSignal.timeout(1_500))).rejects.toThrow("LAB_BYTE_LIMIT");
    await expect(requestPinned(destination, "HEAD", () => {}, AbortSignal.timeout(80))).rejects.toThrow();
  } finally {
    server.closeAllConnections();
    server.close();
  }
});

it("streams a real HTTP response over Unix and blocks submissions and CONNECT", async () => {
  const { request } = await import("node:http");
  const { serveNativeProxy } = await import("../../packages/security/native-proxy");
  const upstreamHit = vi.fn();
  const upstream = serveHttp((req, res) => {
    upstreamHit(req.method, req.headers.host, req.url);
    res.writeHead(200, { "Content-Type": "text/plain" });
    res.write("fixture ");
    res.end("body");
  });
  upstream.listen(0, "127.0.0.1");
  await once(upstream, "listening");
  const endpoint = upstream.address();
  if (!endpoint || typeof endpoint === "string") throw new Error("INVALID_TEST_PORT");
  const directory = await mkdtemp(join(tmpdir(), "eiaudit-proxy-"));
  const socketPath = join(directory, "gateway.sock");
  const gateway = await serveNativeProxy(socketPath, {
    authorize: async (input) => {
      if (input !== "http://lab.example.org/proof") throw new Error("FORBIDDEN");
      return localPeer(endpoint.port);
    },
    redirect: () => undefined,
  });
  const ask = async (method: string, path = "http://lab.example.org/proof") => {
    const req = request({ method, path, socketPath, headers: { Host: "lab.example.org" }, signal: AbortSignal.timeout(2000) });
    const ready = once(req, "response");
    req.end();
    const [res] = await ready;
    let body = "";
    for await (const chunk of res) body += String(chunk);
    return { status: res.statusCode, body };
  };
  try {
    expect(await ask("GET")).toEqual({ status: 200, body: "fixture body" });
    expect(await ask("POST")).toMatchObject({ status: 403 });
    expect(await ask("GET", "http://127.0.0.1/")).toMatchObject({ status: 403 });
    await expect(ask("CONNECT", "lab.example.org:443")).rejects.toThrow();
    expect(upstreamHit).toHaveBeenCalledExactlyOnceWith("GET", "lab.example.org", "/proof");
  } finally {
    await gateway.close();
    upstream.close();
    await rm(directory, { recursive: true, force: true });
  }
});
