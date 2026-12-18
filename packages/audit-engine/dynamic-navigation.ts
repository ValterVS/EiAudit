import { Agent, request, type IncomingMessage } from "node:http";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { connect } from "node:tls";
import { controlledFixtures, fixtureFinalUrl } from "@eiaudit/shared/controlled";
import { dynamicSocket, fixtureCAPath } from "./dynamic-fixture.ts";
import { trustIsolatedFixtureCA } from "./lab-certificates.ts";
import { relayProxy } from "./proxy-relay.ts";

async function askGateway(path: string, method: "GET" | "HEAD", host: string) {
  const outgoing = request({
    socketPath: dynamicSocket, path, method, headers: { Host: host }, agent: false,
    signal: AbortSignal.timeout(3_000),
  });
  const incoming = once(outgoing, "response");
  outgoing.end();
  const [response] = await incoming as [IncomingMessage];
  return response;
}

async function headSecure(target: URL, ca: Buffer) {
  const signal = AbortSignal.timeout(4_000);
  const authority = `${target.hostname}:443`;
  const outgoing = request({
    socketPath: dynamicSocket, path: authority, method: "CONNECT", headers: { Host: authority },
    signal, agent: false,
  });
  const connected = once(outgoing, "connect", { signal });
  outgoing.end();
  const [response, socket, head] = await connected;
  if (response.statusCode !== 200 || head.length) {
    socket.destroy();
    throw new Error("POLICY_BLOCKED");
  }
  const tls = connect({ socket, servername: target.hostname, ca, rejectUnauthorized: true });
  const agent = new Agent({ keepAlive: false });
  agent.createConnection = () => tls;
  try {
    await once(tls, "secureConnect", { signal });
    const head = request({
      hostname: target.hostname, path: target.pathname, method: "HEAD", agent, signal,
      headers: { Host: target.hostname, Connection: "close" },
    });
    const received = once(head, "response", { signal });
    head.end();
    const [result] = await received as [IncomingMessage];
    result.resume();
    if (result.statusCode === 403) return undefined;
    return result.statusCode;
  } finally {
    agent.destroy();
    tls.destroy();
    socket.destroy();
  }
}

export async function openDynamicNavigation(fixture: "dynamic" | "https_dynamic") {
  const url = controlledFixtures[fixture];
  const ca = fixture === "https_dynamic" ? await readFile(fixtureCAPath) : undefined;
  if (ca) await trustIsolatedFixtureCA(fixtureCAPath);
  const relay = await relayProxy(dynamicSocket);
  return {
    origin: new URL(url).origin,
    url,
    navigation: { nativeProxy: true, finalUrl: fixtureFinalUrl(fixture), readySelector: "#result h2" },
    proxy: relay.proxy,
    close: relay.close,
    async httpStatus(target: string) {
      if (ca) return headSecure(new URL(target), ca);
      const result = await askGateway(target, "HEAD", new URL(target).host);
      result.resume();
      return result.statusCode;
    },
    async counts() {
      const response = await askGateway("/counts", "GET", "localhost");
      let buffer = "";
      for await (const chunk of response) {
        buffer += String(chunk);
        if (buffer.length > 1024) throw new Error("POLICY_BLOCKED");
      }
      const { requests, bytes } = JSON.parse(buffer) as { requests: number; bytes: number };
      if (!Number.isSafeInteger(requests) || requests < 0 || !Number.isSafeInteger(bytes) || bytes < 0) {
        throw new Error("POLICY_BLOCKED");
      }
      return { requests, responseBytes: bytes, limited: false };
    },
  };
}
