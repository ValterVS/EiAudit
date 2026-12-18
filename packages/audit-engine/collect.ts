import { readFile } from "node:fs/promises";
import { networkInterfaces } from "node:os";
import { fixtureSchema, executionSchema, maxResultBytes, viewports, auditTimeoutSeconds, type Fixture } from "@eiaudit/shared/controlled";
import { launchBrowser, measurePerformance, measureViewport } from "./browser.ts";
import { serveDynamicGateway } from "./dynamic-fixture.ts";
import { openDynamicNavigation } from "./dynamic-navigation.ts";
import { fixturePath, isFixtureRequest, serveFixture } from "./fixture.ts";
import { evaluated, measured, passiveHeaders, reviewMarkup, type CategoryResult } from "./findings.ts";

async function cgroup(file: string) {
  return readFile(`/sys/fs/cgroup/${file}`, "utf8").catch(() => "");
}

export function verifyIsolatedProcess() {
  if (
    process.platform !== "linux" || process.getuid?.() !== 10001 ||
    Object.values(networkInterfaces()).flat().some((address) => address && !address.internal) ||
    ["DATABASE_URL", "BETTER_AUTH_SECRET", "GH_TOKEN", "GITHUB_TOKEN", "OPENAI_API_KEY"].some((name) => process.env[name])
  ) throw new Error("POLICY_BLOCKED");

}

export async function verifyResourceLimits() {
  const [cpu, memory, pids] = await Promise.all([cgroup("cpu.max"), cgroup("memory.max"), cgroup("pids.max")]);
  const [quota, period] = cpu.trim().split(/\s+/).map(Number);
  if (
    !quota || !period || quota / period > 2 ||
    !Number(memory) || Number(memory) > 1_610_612_736 ||
    !Number(pids) || Number(pids) > 256
  ) throw new Error("RESOURCE_LIMITS_UNAVAILABLE");
}

async function cpuTime() {
  const match = /^usage_usec (\d+)$/m.exec(await cgroup("cpu.stat"));
  return match ? Number(match[1]) / 1000 : undefined;
}

async function openLocalFixture(fixture: Fixture) {
  const local = await serveFixture();
  return {
    ...local,
    url: new URL(fixturePath(fixture), local.origin).href,
    proxy: undefined,
    navigation: undefined,
    async httpStatus(target: string) {
      if (!isFixtureRequest(local.origin, target, "HEAD")) throw new Error("POLICY_BLOCKED");
      const response = await fetch(target, { method: "HEAD", redirect: "error", signal: AbortSignal.timeout(2_000) });
      return response.status;
    },
  };
}

async function audit(fixture: Fixture, verifiedLimits: boolean) {
  const started = performance.now();
  const cpuStarted = verifiedLimits ? await cpuTime() : undefined;
  const phases: { name: string; durationMs: number }[] = [];
  const measure = async <T>(name: string, work: () => Promise<T>) => {
    const start = performance.now();
    try {
      return await work();
    } finally {
      phases.push({ name, durationMs: Math.round(performance.now() - start) });
    }
  };

  const local = (fixture === "dynamic" || fixture === "https_dynamic") ? await openDynamicNavigation(fixture) : await openLocalFixture(fixture);
  try {
    const browser = await measure("sandbox", () => launchBrowser(local.proxy));
    try {
      const { url, origin, proxy, navigation } = local;
      const desktop = await measure("desktop", () => measureViewport(browser, origin, url, "desktop", navigation)).catch(() => undefined);
      const mobile = await measure("mobile", () => measureViewport(browser, origin, url, "mobile", navigation)).catch(() => undefined);
      const performanceResult = await measure("lighthouse", () => measurePerformance(url, proxy, navigation?.finalUrl)).catch(() => undefined);

      let seo: ReturnType<typeof reviewMarkup> | undefined;
      let seoResult: CategoryResult | undefined;
      if (desktop?.html) {
        await measure("seo", async () => {
          seo = reviewMarkup(desktop.html!, desktop.headers, local.origin);
          const source = { tool: "Verificação HTTP local", version: "1" };
          for (const resource of ["robots.txt", "sitemap.xml"]) {
            const target = new URL(`/${resource}`, local.origin).href;
            const status = await local.httpStatus(target).catch(() => undefined);
            seo.metrics.push(status
              ? measured(resource, status, "HTTP", source)
              : { status: "unavailable", name: resource, reason: "A consulta local falhou." });
          }
          seoResult = evaluated("seo", seo.metrics, seo.findings);
        }).catch(() => {});
      }

      const accessibility = [desktop?.accessibility, mobile?.accessibility];
      const hasAccessibility = accessibility.some(Boolean);
      const accessibilityResult = hasAccessibility ? evaluated("accessibility", accessibility.flatMap((scan, index) =>
        scan?.metrics ?? [{ status: "unavailable" as const, name: `axe-core (${Object.keys(viewports)[index]})`, reason: "A verificação desta viewport falhou." }],
      ), accessibility.flatMap((scan) => scan?.findings ?? [])) : undefined;
      const responsiveness = desktop || mobile ? evaluated("responsiveness",
        [desktop, mobile].flatMap((page, index) => page?.metrics ??
          [{ status: "unavailable" as const, name: `Layout (${Object.keys(viewports)[index]})`, reason: "A coleta desta viewport falhou." }]),
        [desktop, mobile].flatMap((page) => page?.responsiveFindings ?? []),
      ) : undefined;
      const categories: CategoryResult[] = [
        performanceResult ?? { status: "unavailable", category: "performance", reason: "CHECK_UNAVAILABLE" },
        seoResult ?? { status: "unavailable", category: "seo", reason: "CHECK_UNAVAILABLE" },
        accessibilityResult ?? { status: "unavailable", category: "accessibility", reason: "CHECK_UNAVAILABLE" },
        desktop || mobile ? passiveHeaders((desktop ?? mobile)!.headers, fixture === "https_dynamic")
          : { status: "unavailable", category: "passive_security", reason: "CHECK_UNAVAILABLE" },
        responsiveness ?? { status: "unavailable", category: "responsiveness", reason: "CHECK_UNAVAILABLE" },
        { status: "not_run", category: "ui_ux", reason: "ANALYSIS_PENDING" },
        { status: "not_run", category: "conversion", reason: "ANALYSIS_PENDING" },
      ];
      const { limited, requests, responseBytes } = await local.counts();
      if (limited) throw new Error("POLICY_BLOCKED");

      const cpuFinished = verifiedLimits ? await cpuTime() : undefined;
      const memoryPeakBytes = verifiedLimits ? Number(await cgroup("memory.peak")) || undefined : undefined;
      const output = executionSchema.parse({
        version: 1,
        result: { version: 1, categories, execution: {
          engine: "controlled/1", fixture, resourceControl: verifiedLimits ? "verified" : "fixture_lab", durationMs: Math.round(performance.now() - started),
          phases, requests, responseBytes, pageSignals: seo?.signals,
          cpuMs: cpuFinished != null && cpuStarted != null ? Math.max(0, cpuFinished - cpuStarted) : undefined,
          memoryPeakBytes,
        } },
        screenshots: [desktop?.screenshot, mobile?.screenshot].filter(Boolean),
      });
      if (Buffer.byteLength(JSON.stringify(output.result)) > maxResultBytes) throw new Error("POLICY_BLOCKED");
      return output;
    } finally {
      await browser.close();
    }
  } finally {
    local.close();
  }
}

export async function runFixtureCommand(requireResourceLimits: boolean) {
  const watchdog = setTimeout(() => {
    process.stdout.write('{"error":"TIMEOUT"}\n', () => process.exit(2));
  }, auditTimeoutSeconds * 1000);
  try {
    verifyIsolatedProcess();
    if (requireResourceLimits) await verifyResourceLimits();
    if (process.argv[2] === "--gateway-dynamic" || process.argv[2] === "--gateway-https") {
      const gateway = await serveDynamicGateway(process.argv[2] === "--gateway-https");
      process.stdout.write('{"gatewayReady":true}\n');
      try {
        await new Promise<void>((resolve) => {
          process.once("SIGTERM", resolve);
          process.once("SIGINT", resolve);
        });
      } finally {
        await gateway.close();
      }
    } else if (process.argv[2] === "--probe") {
      const browser = await launchBrowser();
      await browser.close();
      process.stdout.write('{"ready":true}\n');
    } else {
      const fixture = fixtureSchema.parse(process.argv[2]);
      process.stdout.write(JSON.stringify(await audit(fixture, requireResourceLimits)) + "\n");
    }
  } catch (error) {
    const message = (error as Error).message;
    const code = ["POLICY_BLOCKED", "SANDBOX_UNAVAILABLE", "RESOURCE_LIMITS_UNAVAILABLE"].includes(message) ? message : "INTERNAL_ERROR";
    process.stdout.write(JSON.stringify({ error: code }) + "\n");
    process.exitCode = 2;
  } finally {
    clearTimeout(watchdog);
  }
}
