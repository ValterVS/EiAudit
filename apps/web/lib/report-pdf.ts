import { existsSync } from "node:fs";
import { join } from "node:path";
import PDFDocument from "pdfkit";
import type { AuditResult } from "@eiaudit/shared";
import type { Diagnosis } from "@eiaudit/shared/diagnosis";
import { categoryNames, priorities } from "./report-labels";

type PdfReport = {
  website: string;
  date: Date;
  partial: boolean;
  result: AuditResult;
  diagnosis: Diagnosis | undefined;
  simulated: boolean;
  evidenceLabels: Record<string, string>;
  images: { name: string; png: Buffer }[];
};
const fontDirectory = "node_modules/@fontsource/dm-sans/files";
const localFonts = join(process.cwd(), fontDirectory);
const fonts = existsSync(localFonts) ? localFonts : join(process.cwd(), "apps/web", fontDirectory);
const regularFont = join(fonts, "dm-sans-latin-400-normal.woff");
const boldFont = join(fonts, "dm-sans-latin-700-normal.woff");

const brand = "#24593f";
const ink = "#202722";
const muted = "#4e5c53";
const left = 52;
const width = 491;
const bottom = 770;
const pdfLimit = 5 * 1024 * 1024;
const number = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 2 });
const priorityRank = { high: 2, medium: 1, low: 0 };

function writeReport(doc: PDFKit.PDFDocument, input: PdfReport) {
  function reserve(height: number) {
    if (doc.y + height > bottom) doc.addPage();
  }
  function text(value: string, size = 10.5, color = ink, bold = false, limit = 700) {
    const content = value.replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/g, " ").slice(0, limit);
    doc.font(bold ? "DMSansBold" : "DMSans").fontSize(size).fillColor(color);
    reserve(doc.heightOfString(content, { width, lineGap: 2.5 }) + 7);
    doc.text(content, left, doc.y, { width, lineGap: 2.5 });
    doc.y += 5;
  }
  function section(title: string, followingHeight = 0) {
    reserve(Math.max(78, followingHeight + 47));
    doc.y += 10;
    doc.moveTo(left, doc.y).lineTo(left + width, doc.y).strokeColor("#dce3dc").lineWidth(0.7).stroke();
    doc.y += 12;
    text(title, 16, brand, true);
  }

  const { diagnosis, result } = input;
  text("EiAudit", 16, brand, true);
  doc.y += 10;
  text("Relatório de auditoria", 27, ink, true);
  text(input.website, 12, brand, false, 2048);
  text(new Intl.DateTimeFormat("pt-BR", { dateStyle: "long", timeZone: "UTC" }).format(input.date), 10, muted);
  text(`${input.partial ? "Auditoria parcial" : "Auditoria concluída"} · Execução controlada em laboratório`, 10, muted);
  if (input.simulated) text("Diagnóstico simulado · Respostas controladas para demonstração", 10, brand, true);

  section("Resumo executivo");
  text(diagnosis?.summary ?? "Relatório técnico com medições, achados e capturas disponíveis da execução.", 11, ink, false, 900);
  const findings = result.categories.flatMap((item) => item.status === "evaluated" ? item.findings : [])
    .filter((finding) => finding.kind === "objective")
    .sort((a, b) => priorityRank[b.priority] - priorityRank[a.priority]);
  const selected = [...new Map(findings.map((finding) => [finding.title, finding])).values()].slice(0, 6);
  if (selected.length) {
    section("Achados prioritários");
    for (const finding of selected) {
      reserve(100);
      text(finding.title, 11, ink, true, 180);
      text(`${categoryNames[finding.category]} · Prioridade ${priorities[finding.priority].toLowerCase()} · ${finding.source.tool}`, 9, muted);
      text(finding.evidence[0]?.summary ?? finding.description, 10, ink, false, 240);
      if (!diagnosis) text(finding.recommendation, 10, ink, false, 320);
    }
  }
  section("Indicadores e categorias");
  for (const item of result.categories) {
    reserve(65);
    text(categoryNames[item.category], 11, ink, true);
    if (item.status !== "evaluated") {
      text(item.reason === "ANALYSIS_PENDING" ? "Sinais de página coletados para interpretação." : "Coleta indisponível.", 10, muted);
      continue;
    }
    if (item.score) text(`${item.score.value}/100 · ${item.score.methodology}`, 10, ink, false, 150);
    const metrics = item.metrics.slice(0, 8).map((metric) => metric.status === "measured"
      ? `${metric.name} · ${number.format(metric.value)} ${metric.unit}` : `${metric.name} · ${metric.reason}`);
    if (metrics.length) text(metrics.join("  |  "), 10);
  }

  if (diagnosis?.recommendations.length) {
    section("Recomendações e plano de ação");
    const ordered = [...diagnosis.recommendations].sort((a, b) => priorityRank[b.priority] - priorityRank[a.priority]);
    for (const item of ordered) {
      reserve(135);
      text(item.title, 11, ink, true);
      text(`${priorities[item.priority]} · ${categoryNames[item.category]} · ${item.kind === "interpretive" ? "Sugestão interpretativa" : "Apoiada por achado técnico"}`, 9, muted);
      text(item.reason);
      text(item.correction);
      text(item.references.map((ref) => `${input.evidenceLabels[ref] ?? "Evidência"} (${ref})`).join("  |  "), 9, muted, false, 420);
    }
  }

  if (input.images.length) {
    reserve(225);
    section("Capturas da página");
    const top = doc.y;
    for (const [index, { name, png }] of input.images.entries()) {
      const x = left + 338 * index;
      doc.font("DMSansBold").fontSize(10).fillColor(ink).text(name, x, top, { lineBreak: false });
      doc.image(png, x, top + 19, { fit: [index === 0 ? 319 : 140, 154] });
    }
    doc.y = top + 184;
  }

  const methodology = [
    "A coleta usa Lighthouse emulado, testes de acessibilidade, SEO, responsividade e segurança passiva. As medições refletem o ambiente da execução.",
    ...(result.execution?.resourceControl === "fixture_lab" ? ["Controles de CPU e RAM do contêiner pendentes de homologação."] : []),
    ...(diagnosis?.limitations ?? []),
  ].join("\n");
  doc.font("DMSans").fontSize(10.5);
  section("Metodologia e limitações", doc.heightOfString(methodology, { width, lineGap: 2.5 }));
  text(methodology, 10.5, ink, false, 2000);

  const { start, count } = doc.bufferedPageRange();
  for (let i = start; i < start + count; i++) {
    doc.switchToPage(i);
    const margin = doc.page.margins.bottom;
    doc.page.margins.bottom = 0;
    doc.moveTo(left, 785).lineTo(left + width, 785).strokeColor("#dce3dc").stroke();
    doc.font("DMSans").fontSize(9).fillColor(muted);
    doc.text("EiAudit · Relatório técnico", left, 797, { lineBreak: false });
    doc.text(`Página ${i - start + 1}/${count}`, left, 797, { width, align: "right", lineBreak: false });
    doc.page.margins.bottom = margin;
  }
}

export function renderReportPdf(input: PdfReport): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", margin: left, bufferPages: true, info: { Title: "EiAudit — Relatório de auditoria" } });
    const chunks: Buffer[] = [];
    doc.registerFont("DMSans", regularFont);
    doc.registerFont("DMSansBold", boldFont);
    let bytes = 0;
    const timeout = setTimeout(() => doc.destroy(new Error("PDF_TIMEOUT")), 8000);
    doc.on("error", (error) => { clearTimeout(timeout); reject(error); });
    doc.on("data", (part: Buffer) => {
      bytes += part.length;
      if (bytes > pdfLimit) doc.destroy(new Error("PDF_LIMIT"));
      else chunks.push(part);
    });
    doc.on("end", () => { clearTimeout(timeout); resolve(Buffer.concat(chunks, bytes)); });
    try {
      writeReport(doc, input);
      doc.end();
    } catch (error) {
      doc.destroy(error instanceof Error ? error : new Error("PDF_UNAVAILABLE"));
    }
  });
}
