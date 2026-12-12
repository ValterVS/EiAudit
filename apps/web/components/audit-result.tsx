import Image from "next/image";
import { type AuditResult } from "@eiaudit/shared";
import { viewports } from "@eiaudit/shared/controlled";

import { categoryNames as names } from "../lib/report-labels";

const severities = { info: "Informativa", low: "Baixa", medium: "Média", high: "Alta", critical: "Crítica" };
const severityRank = { info: 0, low: 1, medium: 2, high: 3, critical: 4 };
const priorityRank = { low: 0, medium: 1, high: 2 };
const number = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 2 });
const viewportNames = { desktop: "Desktop", mobile: "Mobile emulado" };
type Category = AuditResult["categories"][number];

function CategoryReport({ category }: { category: Category }) {
  return (
    <details className="category-report">
      <summary>
        <span>{names[category.category]}</span>
        <span className="category-report-status">
          {category.status === "evaluated" ? (category.score ? `${category.score.value}/100` : "Coleta disponível")
            : category.reason === "ANALYSIS_PENDING" ? "Sinais de página" : "Indisponível"}
        </span>
      </summary>
      {category.status === "evaluated" ? (
        <>
          {category.score && <p className="report-score"><strong>{category.score.value}/100</strong> {category.score.methodology}</p>}
          {category.category === "passive_security" && <p>Observações da resposta HTTP da página de teste. A análise passiva não certifica a segurança.</p>}
          {category.category === "accessibility" && <p>Verificações automatizadas. Itens incompletos exigem revisão manual.</p>}
          <dl className="report-metrics">
            {category.metrics.map((metric, index) => (
              <div key={`${metric.name}-${index}`}>
                <dt>{metric.name}</dt>
                <dd>{metric.status === "measured"
                  ? `${number.format(metric.value)} ${metric.unit}`
                  : metric.reason}</dd>
              </div>
            ))}
          </dl>
          {category.findings.length > 0 && (
            <ul className="findings">
              {category.findings.map((finding) => (
                <li key={finding.id}>
                  <h4>{finding.title}</h4>
                  <p className="finding-source">{severities[finding.severity]} · {finding.source.tool}</p>
                  {finding.evidence?.map((evidence, index) => (
                    <p key={index}>{evidence.summary}{evidence.element && <> <code>{evidence.element}</code></>}</p>
                  ))}
                  <p>{finding.recommendation}</p>
                </li>
              ))}
            </ul>
          )}
        </>
      ) : (
        <p>{category.reason === "ANALYSIS_PENDING" ? "O motor técnico coleta sinais para o diagnóstico interpretativo." : "A coleta desta categoria ficou indisponível."}</p>
      )}
    </details>
  );
}

export function AuditResultView({ result }: { result: AuditResult }) {
  const ranked = result.categories.flatMap((category) => category.status === "evaluated" ? category.findings : [])
    .sort((left, right) => priorityRank[right.priority] - priorityRank[left.priority]
      || severityRank[right.severity] - severityRank[left.severity]);
  const used = new Set<string>();
  const top = ranked.filter(({ title }) => {
    if (used.has(title)) return false;
    used.add(title);
    return true;
  }).slice(0, 3);
  const performance = result.categories.find((item) => item.category === "performance" && item.status === "evaluated");
  const metrics = performance?.status === "evaluated" ? performance.metrics.filter((metric) =>
    metric.status === "measured" && ["LCP", "CLS", "TBT"].includes(metric.name)) : [];
  return (
    <>
      <section className="audit-report">
        <h2>Resumo técnico</h2>
        {result.execution?.resourceControl === "fixture_lab" && <p>Página de teste em laboratório. Os limites de CPU e RAM por contêiner não puderam ser homologados.</p>}
        {result.execution && (
          <p>Execução controlada · {number.format(result.execution.durationMs / 1000)} s · {result.execution.requests} requisições locais</p>
        )}
      </section>
      {top.length > 0 && (
        <section className="audit-report">
          <h2>Achados prioritários</h2>
          <ul className="findings">
            {top.map((finding) => (
              <li key={`${finding.category}-${finding.id}`}>
                <h3>{finding.title}</h3>
                <p>{names[finding.category]} · Severidade {severities[finding.severity].toLowerCase()}</p>
              </li>
            ))}
          </ul>
        </section>
      )}
      {performance?.status === "evaluated" && metrics.length > 0 && (
        <section className="audit-report">
          <h2>Indicadores técnicos</h2>
          <dl className="report-metrics report-indicators">
            {performance.score && <div><dt>Lighthouse mobile</dt><dd>{performance.score.value}/100</dd></div>}
            {metrics.map((metric) => metric.status === "measured" && (
              <div key={metric.name}><dt>{metric.name}</dt><dd>{number.format(metric.value)} {metric.unit}</dd></div>
            ))}
          </dl>
        </section>
      )}
      <section className="audit-report">
        <h2>Categorias e evidências</h2>
        {result.categories.map((category) => <CategoryReport key={category.category} category={category} />)}
      </section>
    </>
  );
}

export function AuditScreenshots({ id, screenshots }: { id: string; screenshots: ("desktop" | "mobile")[] }) {
  if (screenshots.length === 0) return null;
  return (
    <section className="audit-report">
      <h2>Capturas da página</h2>
      <div className="report-screenshots">
        {screenshots.map((viewport) => (
          <figure key={viewport}>
            <figcaption>{viewportNames[viewport]} · {viewports[viewport].width} × {viewports[viewport].height}</figcaption>
            <Image unoptimized src={`/api/audits/${id}/screenshots/${viewport}`}
              alt={`Captura da página auditada em ${viewportNames[viewport].toLowerCase()}`} {...viewports[viewport]} />
          </figure>
        ))}
      </div>
    </section>
  );
}
