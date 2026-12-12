import type { Route } from "playwright";
import { fetchDocument, unixExchange, type Exchange } from "@eiaudit/security/gateway";
import { auditTimeoutSeconds } from "@eiaudit/shared/controlled";
import { launchBrowser, measureViewport } from "./browser.ts";
import { verifyIsolatedProcess, verifyResourceLimits } from "./collect.ts";

const allowedResources = new Set(["stylesheet", "image", "font"]);

/**
 * Acquisition-only candidate. The caller supplies the private per-job gateway socket.
 * There is no application or worker entry point for this path until host homologation.
 */
export async function collectPublicPage(input: string, socketPath: string, cancellation: AbortSignal) {
  verifyIsolatedProcess();
  await verifyResourceLimits();
  const signal = AbortSignal.any([cancellation, AbortSignal.timeout(auditTimeoutSeconds * 1000)]);
  const exchange = unixExchange(socketPath);
  const document = await fetchDocument(input, exchange, signal);
  const { response } = document;
  if (response.status !== 200 || !/^text\/html(?:\s*;|$)/i.test(response.headers["content-type"] ?? "")) {
    throw new Error("TARGET_UNAVAILABLE");
  }
  const navigation = { route: staticRoutes(document, exchange, signal), javascript: false };
  const browser = await launchBrowser();
  // Close pending Playwright operations on cancellation. The enclosing executor also has a hard watchdog.
  const close = () => { void browser.close().catch(() => {}); };
  signal.addEventListener("abort", close, { once: true });
  try {
    signal.throwIfAborted();
    const origin = new URL(document.finalUrl).origin;
    const desktop = await measureViewport(browser, origin, document.finalUrl, "desktop", navigation);
    const mobile = await measureViewport(browser, origin, document.finalUrl, "mobile", navigation);
    const seo = await Promise.all(["/robots.txt", "/sitemap.xml"].map(async (path) => {
      try {
        const result = await fetchDocument(new URL(path, origin).href, exchange, signal, "HEAD");
        return { path, status: result.response.status };
      } catch {
        return { path, status: null };
      }
    }));
    return { requestedUrl: document.requestedUrl, finalUrl: document.finalUrl, desktop, mobile, seo };
  } finally {
    signal.removeEventListener("abort", close);
    await browser.close();
  }
}

export function staticRoutes(
  document: Awaited<ReturnType<typeof fetchDocument>>, exchange: Exchange, signal: AbortSignal,
) {
  return async (route: Route) => {
    const req = route.request();
    try {
      if (req.isNavigationRequest()) {
        const frame = req.frame();
        if (frame.parentFrame() || req.method() !== "GET" || req.url() !== document.finalUrl) {
          await route.abort();
          return;
        }
        await route.fulfill(document.response);
        return;
      }

      if (!allowedResources.has(req.resourceType()) || req.method() !== "GET") {
        await route.abort();
        return;
      }
      const response = await exchange(req.url(), "GET", signal);
      // Replaying a redirected resource under a different URL can change origin/base semantics.
      if (response.status >= 300 && response.status < 400) {
        await route.abort();
        return;
      }
      await route.fulfill(response);
    } catch {
      await route.abort().catch(() => {});
    }
  };
}
