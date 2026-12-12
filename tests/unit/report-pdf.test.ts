import { once } from "node:events";
import { createServer } from "node:http";
import { expect, test } from "vitest";
import { renderReportPdf } from "../../apps/web/lib/report-pdf";

test("renders a technical A4 PDF with local fonts and no external resource requests", async () => {
  let requests = 0;
  const server = createServer((_request, response) => {
    requests += 1;
    response.end();
  }).listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Expected loopback server");
    const website = `http://127.0.0.1:${address.port}/fixture`;
    const pdf = await renderReportPdf({
      website, date: new Date("2026-01-01T12:00:00Z"), partial: true, simulated: false, diagnosis: undefined,
      result: { version: 1, categories: [{ status: "unavailable", category: "performance", reason: "CHECK_UNAVAILABLE" }] },
      evidenceLabels: {}, images: [],
    });
    const raw = pdf.toString("latin1");
    expect(raw).toMatch(/^%PDF-/);
    expect(raw).toContain("/MediaBox [0 0 595.28 841.89]");
    expect(raw).toContain("/FontFile2");
    expect(raw).not.toMatch(/\/URI\b|\/OpenAction\b|\/JavaScript\b|\/Launch\b/);
    expect(requests).toBe(0);
  } finally {
    server.close();
  }
});
