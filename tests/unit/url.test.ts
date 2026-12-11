import { describe, expect, it } from "vitest";
import { maxAuditUrlLength, validateAuditUrl } from "../../packages/security/url";

describe("URL syntax boundary", () => {
  it.each([
    [" HTTPS://ExAmple.COM:443/a/../b?q=1#fragment ", "https://example.com/b?q=1"],
    ["http://example.com.:80", "http://example.com/"],
    ["https://café.com.br", "https://xn--caf-dma.com.br/"],
    ["http://8.8.8.8", "http://8.8.8.8/"],
    ["https://[2606:4700:4700::1111]/", "https://[2606:4700:4700::1111]/"],
  ])("normalizes %s", (input, url) => {
    expect(validateAuditUrl(input)).toEqual({ ok: true, url });
  });

  it.each([
    "", "example.com", "//example.com", "ftp://example.com", "javascript:alert(1)",
    "https:///example.com", "https://exa\\mple.com", "https://exam\tple.com",
    "https://example.com/one two", "https://user:pass@example.com", "https://@example.com",
    "http://example.com:443", "https://example.com:8080", "http://localhost.",
    "http://admin", "https://service.internal", "https://api.home.arpa", "https://a.local",
    "http://127.1", "http://2130706433", "http://0x7f000001", "http://0177.0.0.1",
    "http://10.0.0.1", "http://172.16.1.1", "http://192.168.1.1", "http://169.254.169.254",
    "http://100.64.0.1", "http://192.0.2.1", "http://198.18.0.1", "http://224.0.0.1",
    "http://240.0.0.1", "http://0.0.0.0", "http://[::]", "http://[::1]",
    "http://[::ffff:192.168.1.1]", "http://[fe80::1]", "http://[fc00::1]",
    "http://[2001:db8::1]", "http://[ff02::1]", "http://[3fff::1]",
  ])("rejects %s", (input) => {
    expect(validateAuditUrl(input).ok).toBe(false);
  });

  it("limits raw and normalized length", () => {
    const base = "https://example.com/";
    expect(validateAuditUrl(base.padEnd(maxAuditUrlLength, "a")).ok).toBe(true);
    expect(validateAuditUrl(base.padEnd(maxAuditUrlLength + 1, "a")).ok).toBe(false);
    expect(validateAuditUrl(base + "á".repeat(400)).ok).toBe(false);
  });
});
