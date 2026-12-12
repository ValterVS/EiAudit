import { createHash } from "node:crypto";
import sharp from "sharp";
import { auditResultSchema, type AuditResult } from "@eiaudit/shared";
import type { Viewport } from "@eiaudit/shared/controlled";
import { diagnosisSchema } from "@eiaudit/shared/diagnosis";

type Category = AuditResult["categories"][number]["category"];
type Ref = { id: string; label: string; category?: Category; priority?: "high" | "medium" | "low"; kind: "finding" | "metric" | "image" | "signals" };
type Image = { id: string; data: string };

function safeExcerpt(text: string, max: number) {
  return text.normalize("NFC")
    .replace(/(?:https?:\/\/|www\.)\S+|\S+@\S+\.\S+|[\w-]+\.(?:com|org|net|br|io)\/\S*/giu, "[removido]")
    .replace(/\b(?:bearer|token|secret|password|api[_ -]?key)\s*[:=]?\s+\S+|\b\S+=[^\s&]+|\bsk-[a-z0-9_-]{8,}/giu, "[removido]")
    .replace(/\+?\d[\d .()\-]{7,}\d/gu, "[removido]")
    .replace(/[\p{Cc}\p{Cf}<>]/gu, " ").trim().slice(0, max);
}

const refId = (prefix: string, category: Category, id: string) =>
  `${prefix}.${category}.${createHash("sha256").update(id).digest("hex").slice(0, 16)}`;

export async function prepareEvidence(result: unknown, images: { viewport: Viewport; png: Buffer }[]) {
  const parsed = auditResultSchema.parse(result);
  const refs = new Map<string, Ref>();
  const categories = parsed.categories.map((category) => {
    if (category.status !== "evaluated") return { category: category.category, status: category.status, reason: category.reason };
    const findings = category.findings.filter(({ kind }) => kind === "objective").slice(0, 5).map((finding) => {
      const id = refId("finding", category.category, finding.id);
      refs.set(id, { id, label: safeExcerpt(finding.title, 100), priority: finding.priority, category: category.category, kind: "finding" });
      return { id, title: safeExcerpt(finding.title, 100), severity: finding.severity, priority: finding.priority,
        evidence: finding.evidence?.slice(0, 1).map(({ summary }) => safeExcerpt(summary, 180)) };
    });
    const metrics = category.metrics.slice(0, 8).map((metric) => {
      const name = safeExcerpt(metric.name, 64);
      if (metric.status !== "measured") return { name, status: metric.status };
      const id = refId("metric", category.category, `${metric.name}:${metric.context}`);
      refs.set(id, { id, label: name, category: category.category, kind: "metric" });
      return { id, name, status: metric.status, context: metric.context, value: metric.value, unit: safeExcerpt(metric.unit, 22) };
    });
    return { category: category.category, status: category.status, findings, metrics };
  });
  const signals = parsed.execution?.pageSignals;
  const page = signals ? {
    id: "page.signals", headings: signals.headings.slice(0, 5).map((value) => safeExcerpt(value, 100)),
    actions: signals.actions.slice(0, 5).map((value) => safeExcerpt(value, 100)),
    contactLinks: signals.contactLinks, formCount: signals.formCount,
  } : undefined;
  if (page) refs.set(page.id, { id: page.id, label: "Sinais da página", kind: "signals" });

  const visuals: Image[] = [];
  for (const { viewport, png } of images.slice(0, 2)) {
    if (png.length > 384 * 1024) continue;
    const resized = await sharp(png, { limitInputPixels: 2_000_000 }).resize({
      width: 768, height: 768, fit: "inside", withoutEnlargement: true,
    }).flatten({ background: "#ffffff" }).jpeg({ quality: 58 }).toBuffer();
    if (resized.length > 150 * 1024) continue;
    const id = `visual.${viewport}`;
    refs.set(id, { id, label: viewport === "desktop" ? "Captura desktop" : "Captura mobile", kind: "image" });
    visuals.push({ id, data: `data:image/jpeg;base64,${resized.toString("base64")}` });
  }
  const text = JSON.stringify({
    schema: 1, context: parsed.execution ? "controlled_lab" : "limited",
    categories, page, images: visuals.map(({ id }) => id),
  });
  if (Buffer.byteLength(text) > 22_000 || !refs.size) throw new Error("NO_EVIDENCE");
  return { text, refs, visuals };
}
export type PreparedEvidence = Awaited<ReturnType<typeof prepareEvidence>>;

export function validateDiagnosis(value: unknown, refs: PreparedEvidence["refs"]) {
  const result = diagnosisSchema.parse(value);
  // The application renders facts from the collector. Free-text claims remain advice.
  const texts = [result.summary, ...result.limitations, ...result.recommendations.flatMap((r) => [r.title, r.reason, r.correction])];
  if (texts.some((text) => /<[^>]*>|https?:\/\/|\S+@\S+\.\S+|\bsk-[a-z0-9_-]{8,}|(?:R\$|US\$|\d\s*%)/iu.test(text))) {
    throw new Error("INVALID_OUTPUT");
  }
  if (new Set(result.problems).size !== result.problems.length ||
    result.problems.some((id) => refs.get(id)?.kind !== "finding")) throw new Error("INVALID_OUTPUT");
  const titles = new Set<string>();
  for (const item of result.recommendations) {
    const title = item.title.toLocaleLowerCase("pt-BR");
    if (titles.has(title) || new Set(item.references).size !== item.references.length) throw new Error("INVALID_OUTPUT");
    titles.add(title);
    const evidence = item.references.map((id) => refs.get(id));
    if (evidence.some((ref) => !ref || (ref.category && ref.category !== item.category))) throw new Error("INVALID_OUTPUT");
    if (item.kind === "grounded" && !evidence.some((ref) => ref?.kind === "finding" || ref?.kind === "metric")) {
      throw new Error("INVALID_OUTPUT");
    }
    if (item.category === "ui_ux" && (item.kind !== "interpretive" || !evidence.some((ref) => ref?.kind === "image"))) {
      throw new Error("INVALID_OUTPUT");
    }
    if (item.category === "conversion" && (item.kind !== "interpretive" ||
      !evidence.some((ref) => ref?.kind === "image" || ref?.kind === "signals"))) throw new Error("INVALID_OUTPUT");
  }
  return result;
}
