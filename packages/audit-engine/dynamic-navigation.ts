import { request, type IncomingMessage } from "node:http";
import { once } from "node:events";
import { dynamicFinalUrl } from "@eiaudit/shared/controlled";
import { dynamicSocket, dynamicUrl } from "./dynamic-fixture.ts";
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

export async function openDynamicNavigation() {
  const relay = await relayProxy(dynamicSocket);
  return {
    origin: new URL(dynamicUrl).origin,
    url: dynamicUrl,
    navigation: { nativeProxy: true, finalUrl: dynamicFinalUrl, readySelector: "#result h2" },
    proxy: relay.proxy,
    close: relay.close,
    async httpStatus(target: string) {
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
