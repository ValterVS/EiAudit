import { describe, expect, it } from "vitest";
import { controlledFixtures, controlledMode, fixtureForUrl } from "../../packages/shared/controlled";
import { fixtureLimits, isFixtureRequest, serveFixture } from "../../packages/audit-engine/fixture";
import { passiveHeaders, reviewMarkup } from "../../packages/audit-engine/findings";

describe("closed controlled-mode policy", () => {
  it("enables only explicit controlled mode and recognized fixture URLs", () => {
    expect(controlledMode({ EIAUDIT_AUDIT_MODE: "controlled" })).toBe(true);
    expect(controlledMode({ EIAUDIT_AUDIT_MODE: "public" })).toBe(false);
    expect(controlledMode({})).toBe(false);
    expect(fixtureForUrl(controlledFixtures.baseline)).toBe("baseline");
    for (const url of ["https://example.org/", controlledFixtures.issues + "?id=1", "http://127.0.0.1/"]) {
      expect(fixtureForUrl(url)).toBeUndefined();
    }
  });

  it("allows only known fixture resources in the same exact origin", () => {
    const origin = "http://127.0.0.1:17777";
    expect(isFixtureRequest(origin, `${origin}/grafico.svg`, "GET")).toBe(true);
    for (const url of [
      "http://127.0.0.1:5432/", "http://[::1]:17777/", "http://169.254.169.254/",
      "https://example.org/", `${origin}/private`, `${origin}/?q=1`,
    ]) expect(isFixtureRequest(origin, url, "GET")).toBe(false);
    expect(isFixtureRequest(origin, `${origin}/`, "POST")).toBe(false);
  });

  it("bounds HTTP traffic sent by the fixture server", async () => {
    const fixture = await serveFixture();
    try {
      for (let i = 0; i < fixtureLimits.requests; i++) {
        const response = await fetch(`${fixture.origin}/`);
        expect(response.status).toBe(200);
        await response.arrayBuffer();
      }
      expect((await fetch(`${fixture.origin}/`)).status).toBe(429);
      expect(fixture.counts()).toMatchObject({ limited: true, requests: fixtureLimits.requests + 1 });
      expect(fixture.counts().responseBytes).toBeLessThan(fixtureLimits.bytes);
    } finally {
      fixture.close();
    }
  });
});

describe("observational checks", () => {
  it("reports absent SEO metadata and observed noindex without inferring index status", () => {
    const html = "<html><header><h2>Fixture</h2></header><img src='/one'><a href='/one'>A</a></html>";
    const report = reviewMarkup(html, { "x-robots-tag": "noindex" }, "http://127.0.0.1:17777");
    expect(report.findings.map(({ id }) => id)).toEqual(["title", "description", "h1", "noindex", "lang", "alt"]);
    expect(report.signals.headings).toEqual(["Fixture"]);
    expect(report.metrics).toContainEqual(expect.objectContaining({ name: "Links internos", value: 1 }));
  });

  it("keeps TLS unavailable and recognizes CSP frame-ancestors", () => {
    const result = passiveHeaders({ "content-security-policy": "default-src 'self'; frame-ancestors 'none'" });
    expect(result).toMatchObject({ status: "evaluated", category: "passive_security" });
    if (result.status !== "evaluated") throw new Error("Check did not execute");
    expect(result.findings.map(({ id }) => id)).toEqual(["nosniff"]);
    expect(result.metrics).toContainEqual(expect.objectContaining({ status: "not_run", name: "Certificado TLS" }));
  });
});
