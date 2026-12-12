import { setTimeout as delay } from "node:timers/promises";
import { expect, it, vi } from "vitest";
import { controlledResolver, resolveDestination, verifyPeer } from "../../packages/security/destination";
import { createEgressSession, fetchDocument } from "../../packages/security/gateway";
import type { UpstreamResponse } from "../../packages/security/pinned-http";
import { publicHttpPolicy } from "../../packages/security/native-proxy";
import { dockerHasResourceControllers } from "../../packages/audit-engine/public-diagnostic";

const signal = new AbortController().signal;
const target = "https://example.org/";
const addresses = ["8.8.8.8", "2606:4700:4700::1111"];
const limits = { requests: 6, concurrent: 2, bytes: 64, response: 40, milliseconds: 2_000, requestMs: 150 };
const reply = (status = 200, headers = {}): UpstreamResponse => ({ status, headers, body: Buffer.alloc(0) });

it("validates both address families and preserves the normalized authority", async () => {
  const resolve = vi.fn(async () => addresses);
  await expect(resolveDestination(target, resolve, signal)).resolves.toMatchObject({
    address: addresses[0], family: 4, hostname: "example.org", port: 443,
  });
  await expect(resolveDestination("http://[2606:4700:4700::1111]/", resolve, signal)).resolves.toMatchObject({
    address: addresses[1], family: 6, port: 80,
  });
  expect(resolve).toHaveBeenCalledTimes(1);
});

it.each([
  "10.0.0.1", "100.100.100.200", "169.254.169.254", "192.0.2.2", "198.18.0.1",
  "::1", "::ffff:8.8.8.8", "fd00:ec2::254", "fe80::1", "2001:db8::1", "64:ff9b::808:808",
])("rejects mixed DNS answers containing %s", async (blocked) => {
  const send = vi.fn(async () => reply());
  const session = createEgressSession(async () => [addresses[0], blocked], send);
  await expect(session.exchange(target, "GET", signal)).rejects.toThrow("DESTINATION");
  expect(send).not.toHaveBeenCalled();
});

it("rejects empty DNS results and unsafe resolver configuration", async () => {
  expect(() => controlledResolver(["127.0.0.1"])).toThrow("DNS");
  await expect(resolveDestination(target, async () => [], signal)).rejects.toThrow("DNS");
});

it("pins the first request and denies a later DNS change to an internal address", async () => {
  const resolve = vi.fn().mockResolvedValueOnce(addresses).mockResolvedValueOnce(["127.0.0.1"]);
  const send = vi.fn(async () => reply());
  const session = createEgressSession(resolve, send);
  await expect(session.exchange(target, "GET", signal)).resolves.toMatchObject({ status: 200 });
  await expect(session.exchange(target, "GET", signal)).rejects.toThrow("DESTINATION");
  expect(send).toHaveBeenCalledOnce();
  expect(send).toHaveBeenCalledWith(expect.objectContaining({ address: addresses[0] }), "GET", expect.any(Function), expect.any(AbortSignal));
});

it("requires the exact connected address and port, including canonical IPv6 equivalence", () => {
  expect(() => verifyPeer({ address: addresses[0], port: 443 }, "1.1.1.1", 443)).toThrow("PEER");
  expect(() => verifyPeer({ address: addresses[0], port: 443 }, addresses[0], 80)).toThrow("PEER");
  expect(() => verifyPeer({ address: addresses[1], port: 443 }, "2606:4700:4700:0:0:0:0:1111", 443)).not.toThrow();
});

it("tracks requested/final URLs and revalidates every redirect, including DNS", async () => {
  const resolve = vi.fn(async () => addresses);
  const send = vi.fn().mockResolvedValueOnce(reply(302, { location: "/canonical" })).mockResolvedValueOnce(reply());
  const session = createEgressSession(resolve, send);
  await expect(fetchDocument(target, session.exchange, signal)).resolves.toMatchObject({
    requestedUrl: target, finalUrl: target + "canonical",
  });
  expect(resolve).toHaveBeenCalledTimes(2);

  const change = createEgressSession(
    async (name) => name === "example.org" ? addresses : ["127.0.0.1"],
    async () => reply(302, { location: "https://other.example.org/" }),
  );
  await expect(fetchDocument(target, change.exchange, signal)).rejects.toThrow("DESTINATION");
});

it.each(["http://127.0.0.1/", "file:///etc/hosts", "https://example.org:8443/", "https://x:y@example.org/"])(
  "rejects a redirect to %s before another exchange",
  async (location) => {
    const exchange = vi.fn(async () => reply(302, { location }));
    await expect(fetchDocument(target, exchange, signal)).rejects.toThrow("DESTINATION");
    expect(exchange).toHaveBeenCalledOnce();
  },
);

it("limits redirect chains to five hops", async () => {
  let index = 0;
  const exchange = vi.fn(async () => reply(302, { location: "/" + ++index }));
  await expect(fetchDocument(target, exchange, signal)).rejects.toThrow("REDIRECT");
  expect(exchange).toHaveBeenCalledTimes(6);
});

it("checks per-response bytes, cumulative bytes and request count", async () => {
  const session = createEgressSession(async () => addresses, async (_, __, meter) => {
    meter(33);
    return reply();
  }, limits);
  await session.exchange(target, "GET", signal);
  await expect(session.exchange(target, "GET", signal)).rejects.toThrow("BUDGET");
  await expect(session.exchange(target, "GET", signal)).rejects.toThrow("BUDGET");

  const singleResponse = createEgressSession(async () => addresses, async (_, __, meter) => {
    meter(41);
    return reply();
  }, limits);
  await expect(singleResponse.exchange(target, "GET", signal)).rejects.toThrow("BUDGET");
  const one = createEgressSession(async () => addresses, async () => reply(), { ...limits, requests: 1 });
  await one.exchange(target, "GET", signal);
  await expect(one.exchange(target, "HEAD", signal)).rejects.toThrow("BUDGET");
});

it("caps concurrent operations and aborts a slow upstream", async () => {
  const session = createEgressSession(async () => addresses, async (_destination, _method, _meter, local) => {
    await delay(1_000, undefined, { signal: local });
    return reply();
  }, { ...limits, concurrent: 1, requestMs: 30 });
  const first = expect(session.exchange(target, "GET", signal)).rejects.toThrow("TIMEOUT");
  await expect(session.exchange(target, "GET", signal)).rejects.toThrow("BUDGET");
  await first;
});

it("applies the DNS policy on the native HTTP path and refuses HTTPS or forbidden redirects", async () => {
  const policy = publicHttpPolicy(async () => addresses);
  await expect(policy.authorize("http://example.org/style.css", signal)).resolves.toMatchObject({
    address: addresses[0], port: 80,
  });
  await expect(policy.authorize("http://127.0.0.1/", signal)).rejects.toThrow("DESTINATION");
  await expect(policy.authorize(target, signal)).rejects.toThrow("PROTOCOL");
  expect(() => policy.redirect("http://example.org/", reply(301, { location: target }))).toThrow("PROTOCOL");
});

it("refuses missing or partial host capability reports", () => {
  expect(dockerHasResourceControllers("2 false false false")).toBe(false);
  expect(dockerHasResourceControllers("2 true true false")).toBe(false);
  expect(dockerHasResourceControllers("")).toBe(false);
  expect(dockerHasResourceControllers("2 true true true")).toBe(true);
});
