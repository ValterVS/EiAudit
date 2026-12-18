import { load } from "cheerio";
import type { auditCategorySchema, categoryResultSchema, findingSchema, metricSchema } from "@eiaudit/shared";

type Category = ReturnType<typeof auditCategorySchema.parse>;
export type CategoryResult = ReturnType<typeof categoryResultSchema.parse>;
export type Finding = ReturnType<typeof findingSchema.parse>;
export type Metric = ReturnType<typeof metricSchema.parse>;
type Severity = Finding["severity"];

export function measured(name: string, value: number, unit: string, source: MetricSource): Metric {
  return { status: "measured", context: "lab", name, value, unit, source };
}

type MetricSource = { tool: string; version?: string };
export function observed(
  category: Category, id: string, title: string, summary: string, recommendation: string,
  source: MetricSource, severity: Severity = "low", element?: string,
): Finding {
  return {
    id, category, title, description: summary, kind: "objective", severity,
    priority: severity === "high" || severity === "critical" ? "high" : severity === "medium" ? "medium" : "low",
    recommendation, source, evidence: [{ source, summary, element }],
  };
}

export function evaluated(category: Category, metrics: Metric[], findings: Finding[]): CategoryResult {
  return { status: "evaluated", category, metrics, findings };
}

export function reviewMarkup(html: string, headers: Record<string, string>, origin: string) {
  if (Buffer.byteLength(html) > 256 * 1024) throw new Error("DOM_LIMIT");
  const $ = load(html);
  const source = { tool: "Cheerio", version: "1.2.0" };
  const headingCount = $("h1").length;
  const title = $("title").first().text().trim();
  const description = $("meta[name=description]").attr("content")?.trim();
  const canonical = $("link[rel=canonical]").attr("href");
  const language = $("html").attr("lang");
  const robots = [
    $("meta[name=robots]").attr("content"),
    headers["x-robots-tag"],
  ].filter(Boolean).join(", ");
  const links = $("a[href]").map((_, node) => $(node).attr("href") ?? "").get();
  const navigable = links.map((link) => URL.parse(link, origin)).filter((url) => url?.protocol === "http:" || url?.protocol === "https:");
  const withoutAlt = $("img:not([alt])").length;
  const findings: Finding[] = [];
  const add = (id: string, title: string, evidence: string, recommendation: string) =>
    findings.push(observed("seo", id, title, evidence, recommendation, source));

  if (!title) add("title", "Título ausente", "O DOM renderizado não contém um título de página preenchido.", "Defina um título descritivo e único.");
  if (!description) add("description", "Descrição ausente", "A meta description está ausente ou vazia.", "Considere uma descrição coerente com o conteúdo da página.");
  if (headingCount !== 1) add("h1", "Estrutura de títulos a revisar", `A página contém ${headingCount} elementos H1.`, "Revise se a hierarquia de títulos identifica o conteúdo principal.");
  if (/(?:^|[\s,])noindex(?:$|[\s,])/.test(robots.toLowerCase())) {
    add("noindex", "Diretiva noindex observada", "Meta robots ou X-Robots-Tag inclui noindex. Isso indica configuração local de indexabilidade.", "Confirme se a página deve ser excluída dos índices.");
  }
  if (!language) add("lang", "Idioma do documento ausente", "O elemento html não declara lang.", "Declare o idioma do documento.");
  if (withoutAlt) add("alt", "Imagens sem atributo alt", `${withoutAlt} imagem(ns) não declaram alt.`, "Use texto alternativo adequado ou alt vazio em imagens decorativas.");

  return {
    findings,
    metrics: [
      measured("H1", headingCount, "elementos", source),
      measured("Headings", $("h1,h2,h3,h4,h5,h6").length, "elementos", source),
      measured("Canonical declarado", canonical ? 1 : 0, "indicador", source),
      measured("Open Graph", $('meta[property^="og:"]').length, "tags", source),
      measured("Metadados sociais", $('meta[name^="twitter:"]').length, "tags", source),
      measured("Blocos JSON-LD", $('script[type="application/ld+json"]').length, "blocos", source),
      measured("Links internos", navigable.filter((url) => url?.origin === origin).length, "links", source),
      measured("Links externos", navigable.filter((url) => url?.origin !== origin).length, "links", source),
    ],
    signals: {
      headings: $("h1,h2,h3").slice(0, 8).map((_, node) => $(node).text().trim().slice(0, 140)).get(),
      actions: $("button,a[role=button],input[type=submit]").slice(0, 8)
        .map((_, node) => ($(node).attr("aria-label") || $(node).text() || $(node).attr("value") || "").trim().slice(0, 100)).get(),
      links: links.length,
      contactLinks: links.filter((link) => /^(mailto:|tel:|https:\/\/(wa\.me|api\.whatsapp\.com)\/)/i.test(link)).length,
      formCount: $("form").length,
    },
  };
}

export function passiveHeaders(headers: Record<string, string>, labTls = false) {
  const source = { tool: "Resposta HTTP da fixture", version: "1" };
  const names = ["strict-transport-security", "content-security-policy", "x-content-type-options", "x-frame-options", "referrer-policy", "permissions-policy"];
  const metrics: Metric[] = names.map((name) => measured(name, headers[name] ? 1 : 0, "presente", source));
  metrics.push(
    labTls
      ? measured("Certificado TLS upstream da fixture", 1, "validado", { tool: "Gateway / PKI de laboratório" })
      : { status: "not_run", name: "Certificado TLS", reason: "A fixture isolada é servida localmente por HTTP." },
    { status: "not_run", name: "Redirecionamento HTTP → HTTPS", reason: labTls ? "O perfil HTTPS admite somente origens HTTPS." : "Não há origem HTTPS na fixture." },
    { status: "not_run", name: "Conteúdo misto", reason: labTls ? "O perfil do gateway bloqueia recursos HTTP antes da coleta." : "Requer uma página HTTPS." },
  );
  const findings = [];
  if (!headers["x-content-type-options"]) {
    findings.push(observed("passive_security", "nosniff", "X-Content-Type-Options ausente",
      "A resposta não envia X-Content-Type-Options.", "Avalie usar nosniff com tipos de conteúdo corretos.", source));
  }
  if (!headers["x-frame-options"] && !/(?:^|;)\s*frame-ancestors\s/i.test(headers["content-security-policy"] ?? "")) {
    findings.push(observed("passive_security", "framing", "Proteção de enquadramento não observada",
      "A resposta não envia frame-ancestors nem X-Frame-Options.", "Restrinja a inclusão da página em iframes quando apropriado.", source));
  }
  return evaluated("passive_security", metrics, findings);
}
