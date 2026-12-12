import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import axe from "axe-core";
import lighthouse from "lighthouse";
import { chromium, type Browser, type Route } from "playwright";
import { maxScreenshotBytes, viewports, type AuditExecution, type Viewport } from "@eiaudit/shared/controlled";
import { evaluated, measured, observed, type Finding, type Metric } from "./findings.ts";
import { isFixtureRequest } from "./fixture.ts";

const chromiumPath = process.env.CHROMIUM_PATH ?? "/usr/bin/chromium";
const browserFlags = ["--disable-background-networking", "--no-first-run"];
const networkFlags = (proxy?: string) => proxy ? [
  `--proxy-server=${proxy}`, "--proxy-bypass-list=<-loopback>", "--disable-quic",
  "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
] : ["--no-proxy-server"];

export async function launchBrowser(proxy?: string) {
  let browser: Browser | undefined;
  try {
    browser = await chromium.launch({
      executablePath: chromiumPath, chromiumSandbox: true, headless: true, timeout: 12_000,
      args: [...browserFlags, ...networkFlags(proxy)],
    });
    const page = await browser.newPage();
    await page.goto("chrome://sandbox/", { timeout: 5_000 });
    const sandbox = await page.locator("body").innerText({ timeout: 5_000 });
    await page.close();
    if (
      !/Seccomp-BPF sandbox\s+Yes/i.test(sandbox) ||
      !/PID namespaces\s+Yes/i.test(sandbox) ||
      !/Network namespaces\s+Yes/i.test(sandbox)
    ) {
      throw new Error("Sandbox disabled");
    }
    return browser;
  } catch {
    await browser?.close().catch(() => {});
    throw new Error("SANDBOX_UNAVAILABLE");
  }
}

const axeSeverity = { minor: "low", moderate: "medium", serious: "high", critical: "critical" } as const;

type Navigation = {
  route?: (route: Route) => Promise<void>;
  javascript?: boolean;
  nativeProxy?: boolean;
  finalUrl?: string;
  readySelector?: string;
};

export async function measureViewport(browser: Browser, origin: string, url: string, viewport: Viewport, navigation?: Navigation) {
  const mobile = viewport === "mobile";
  const context = await browser.newContext({
    viewport: viewports[viewport], deviceScaleFactor: 1, isMobile: mobile, hasTouch: mobile,
    acceptDownloads: false, serviceWorkers: "block",
    javaScriptEnabled: navigation?.javascript ?? true,
  });
  try {
    if (!navigation?.nativeProxy) {
      await context.route("**/*", navigation?.route ?? (async (route) => {
        const request = route.request();
        if (isFixtureRequest(origin, request.url(), request.method())) await route.continue();
        else await route.abort();
      }));
    }
    await context.routeWebSocket("**/*", (socket) => socket.close());
    const page = await context.newPage();
    const response = await page.goto(url, { waitUntil: "load", timeout: 10_000 });
    if (!response?.ok() || page.url() !== (navigation?.finalUrl ?? url)) throw new Error("TARGET_UNAVAILABLE");
    if (navigation?.readySelector) await page.locator(navigation.readySelector).waitFor({ timeout: 5_000 });
    const html = mobile ? undefined : await page.content();
    const headers = response.headers();
    const source = { tool: "Playwright / Chromium", version: browser.version() };
    const dimensions = await page.evaluate(() => ({
      viewportWidth: window.innerWidth,
      documentWidth: document.documentElement.scrollWidth,
      documentHeight: document.documentElement.scrollHeight,
      hasMetaViewport: Boolean(document.querySelector("meta[name=viewport]")),
    }));
    const metrics = [
      measured(`Largura configurada (${viewport})`, viewports[viewport].width, "px", source),
      measured(`Altura configurada (${viewport})`, viewports[viewport].height, "px", source),
      measured(`Largura lógica (${viewport})`, dimensions.viewportWidth, "px CSS", source),
      measured(`Largura do documento (${viewport})`, dimensions.documentWidth, "px CSS", source),
      measured(`Altura do documento (${viewport})`, dimensions.documentHeight, "px CSS", source),
    ];
    const responsiveFindings = [];
    const measurableWidth = Math.min(dimensions.viewportWidth, viewports[viewport].width);
    if (dimensions.documentWidth > measurableWidth + 2) {
      responsiveFindings.push(observed("responsiveness", `overflow-${viewport}`, "Conteúdo excede a largura da tela",
        `Em ${viewport}, o documento mede ${dimensions.documentWidth} px CSS e a largura configurada é ${viewports[viewport].width} px.`,
        "Revise larguras fixas e elementos que forçam rolagem horizontal.", source, "medium"));
    }
    if (mobile && !dimensions.hasMetaViewport) {
      responsiveFindings.push(observed("responsiveness", "viewport", "Meta viewport ausente",
        "O DOM não contém meta viewport.", "Defina a largura da viewport de acordo com o dispositivo.", source));
    }

    let screenshot: AuditExecution["screenshots"][number] | undefined;
    const image = await page.screenshot({ fullPage: false, animations: "disabled", timeout: 8_000 }).catch(() => null);
    if (image && image.length <= maxScreenshotBytes) screenshot = { viewport, png: image.toString("base64") };

    let accessibility: { metrics: Metric[]; findings: Finding[] } | undefined;
    try {
      await page.evaluate(axe.source);
      const result = await page.evaluate(async () => {
        const engine = (window as unknown as { axe: typeof axe }).axe;
        const { violations, incomplete } = await engine.run({ resultTypes: ["violations", "incomplete"] });
        return {
          incomplete: incomplete.length,
          violations: violations.slice(0, 16).map(({ id, help, helpUrl, impact, nodes }) => ({
            id, help, helpUrl, impact, count: nodes.length,
            elements: nodes.slice(0, 3).map(({ target }) => target.map(String).join(" ").slice(0, 160)),
          })),
          violationCount: violations.length,
        };
      });
      const source = { tool: "axe-core", version: axe.version };
      accessibility = {
        metrics: [
          measured(`Violações automatizadas (${viewport})`, result.violationCount, "regras", source),
          measured(`Regras que exigem revisão (${viewport})`, result.incomplete, "regras", source),
        ],
        findings: result.violations.map(({ id, help, helpUrl, impact, count, elements }) => observed(
          "accessibility", `axe-${viewport}-${id}`, help,
          `A regra ${id} sinalizou ${count} elemento(s) em ${viewport}. Referência da regra: ${helpUrl}`,
          `Revise os elementos identificados e aplique a correção indicada em ${helpUrl}.`,
          source, impact ? axeSeverity[impact] : "info", elements.join(", "),
        )),
      };
    } catch {
      // Each viewport can report the missing verification independently.
    }

    return { html, headers, responsiveFindings, metrics, screenshot, accessibility };
  } finally {
    await context.close();
  }
}

const performanceMetrics = {
  "largest-contentful-paint": "LCP",
  "cumulative-layout-shift": "CLS",
  "first-contentful-paint": "FCP",
  "total-blocking-time": "TBT",
  "speed-index": "Speed Index",
  "server-response-time": "Tempo de resposta do documento (Lighthouse)",
} as const;

export async function measurePerformance(url: string, proxy?: string, finalUrl?: string) {
  const profile = await mkdtemp("/tmp/eiaudit-lighthouse-");
  let exited = false;
  const browser = spawn(chromiumPath, [
    "--headless=new", "--remote-debugging-address=127.0.0.1", "--remote-debugging-port=0",
    `--user-data-dir=${profile}`, ...browserFlags, ...networkFlags(proxy), "about:blank",
  ], { stdio: "ignore" });
  browser.once("error", () => { exited = true; });
  browser.once("exit", () => { exited = true; });
  try {
    let port = 0;
    for (let attempt = 0; attempt < 40 && !exited; attempt++) {
      const path = await readFile(`${profile}/DevToolsActivePort`, "utf8").catch(() => "");
      port = Number(path.split("\n")[0]);
      if (Number.isInteger(port) && port > 0 && port <= 65535) break;
      await delay(200);
    }
    if (!port || exited) throw new Error("LIGHTHOUSE_BROWSER_UNAVAILABLE");
    const response = await lighthouse(url, {
      logLevel: "silent", port, hostname: "127.0.0.1", onlyCategories: ["performance"], formFactor: "mobile",
      output: "json", maxWaitForLoad: 30_000,
    });
    const report = response?.lhr;
    const score = report?.categories.performance?.score;
    if (!report || score == null || report.runtimeError || (finalUrl && report.finalDisplayedUrl !== finalUrl)) {
      throw new Error("LIGHTHOUSE_CHECK_UNAVAILABLE");
    }
    const source = { tool: "Lighthouse", version: report.lighthouseVersion };
    const metrics: Metric[] = Object.entries(performanceMetrics).map(([id, name]) => {
      const result = report.audits[id];
      return typeof result?.numericValue === "number" && Number.isFinite(result.numericValue)
        ? measured(name, result.numericValue, result.numericUnit ?? "valor", source)
        : { status: "unavailable", name, reason: "O Lighthouse não retornou um valor para esta execução." };
    });
    metrics.push({ status: "unavailable", name: "INP de campo", reason: "Esta execução é de laboratório." });
    const opportunities = Object.values(report.audits)
      .filter((audit) => audit.details?.type === "opportunity" && audit.score != null && audit.score < 0.9)
      .slice(0, 6)
      .map((audit) => observed(
        "performance", audit.id, audit.title.slice(0, 160),
        `Lighthouse mobile · ${audit.id}${audit.displayValue ? ` · ${audit.displayValue.slice(0, 100)}` : ""}`,
        audit.description.slice(0, 450), source,
      ));
    return {
      ...evaluated("performance", metrics, opportunities),
      score: { value: Math.round(score * 100), methodology: `Lighthouse ${source.version} · mobile · ${report.configSettings.throttlingMethod}` },
    };
  } finally {
    if (!exited) {
      browser.kill("SIGTERM");
      for (let attempt = 0; attempt < 10 && !exited; attempt++) await delay(100);
      if (!exited) browser.kill("SIGKILL");
    }
    await rm(profile, { recursive: true, force: true }).catch(() => {});
  }
}
