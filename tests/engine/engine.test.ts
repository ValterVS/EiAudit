import { expect, it } from "vitest";
import { executeControlledAudit, executeFixtureLab, verifyExecutor } from "../../packages/audit-engine/executor";
import { maxScreenshotBytes } from "../../packages/shared/controlled";

const lab = process.env.EIAUDIT_FIXTURE_LAB === "1";

it("verifies the isolated nonroot Chromium sandbox", async () => {
  if (lab) await expect(verifyExecutor()).rejects.toMatchObject({ code: "RESOURCE_LIMITS_UNAVAILABLE" });
  else await expect(verifyExecutor()).resolves.toBeUndefined();
}, 57_000);

it.each(["baseline", "issues"] as const)("collects real measurements for the %s fixture", async (fixture) => {
  const result = await (lab ? executeFixtureLab : executeControlledAudit)(fixture, AbortSignal.timeout(120_000));
  const { categories, execution } = result.result;
  console.info("Fixture executada", {
    fixture, durationMs: execution?.durationMs, requests: execution?.requests,
    responseBytes: execution?.responseBytes, cpuMs: execution?.cpuMs, memoryPeakBytes: execution?.memoryPeakBytes,
    categories: categories.map(({ category, status }) => [category, status]),
  });
  expect(execution).toMatchObject({ fixture, engine: "controlled/1" });
  expect(execution?.requests).toBeGreaterThan(0);
  expect(execution?.responseBytes).toBeGreaterThan(0);
  if (lab) {
    expect(execution?.resourceControl).toBe("fixture_lab");
    expect(execution?.memoryPeakBytes).toBeUndefined();
  } else expect(execution?.memoryPeakBytes).toBeGreaterThan(0);
  expect(result.screenshots.map((image) => image.viewport)).toEqual(["desktop", "mobile"]);
  for (const screenshot of result.screenshots) {
    const png = Buffer.from(screenshot.png, "base64");
    expect(png.byteLength).toBeLessThanOrEqual(maxScreenshotBytes);
    expect(png.subarray(1, 4).toString()).toBe("PNG");
  }

  const category = (name: typeof categories[number]["category"]) => {
    const item = categories.find((entry) => entry.category === name);
    if (item?.status !== "evaluated") throw new Error(`Unavailable category: ${name}`);
    return item;
  };
  expect(category("performance").score?.methodology).toMatch(/^Lighthouse .*mobile/);
  expect(category("performance").metrics).toContainEqual(expect.objectContaining({
    name: "LCP", context: "lab", status: "measured", value: expect.any(Number),
  }));
  const expectedIds = fixture === "issues" ? ["title", "noindex"] : [];
  expect(category("seo").findings.map(({ id }) => id)).toEqual(expect.arrayContaining(expectedIds));
  expect(category("passive_security").metrics).toContainEqual(expect.objectContaining({ name: "Certificado TLS", status: "not_run" }));
  const accessibility = category("accessibility").findings;
  const responsive = category("responsiveness").findings;
  if (fixture === "issues") {
    expect(accessibility.length).toBeGreaterThan(0);
    expect(responsive.map(({ id }) => id)).toContain("overflow-desktop");
  } else {
    expect(accessibility).toHaveLength(0);
    expect(responsive).toHaveLength(0);
  }
}, 125_000);
