import { randomUUID } from "node:crypto";
import type { latestDiagnosis } from "@eiaudit/database/diagnosis";
import type { DiagnosisConfig } from "@eiaudit/shared/diagnosis-config";
import { diagnosisErrorText, diagnosisSchema, type Diagnosis } from "@eiaudit/shared/diagnosis";
import { requestDiagnosis } from "../app/diagnosis-action";
import { categoryNames, priorities } from "../lib/report-labels";
import { auditDate } from "./audit-history";

type Report = Awaited<ReturnType<typeof latestDiagnosis>>;
type Recommendation = Diagnosis["recommendations"][number];
const assessment = {
  prioridades_identificadas: "Prioridades identificadas",
  ajustes_pontuais: "Ajustes pontuais",
  evidencia_insuficiente: "Evidência insuficiente",
};
const complexity = { high: "Alta", medium: "Média", low: "Baixa", unknown: "Indeterminada" };

export function DiagnosisSummary({ auditId, config, report, queueError }: {
  auditId: string; config: DiagnosisConfig; report: Report; queueError: boolean;
}) {
  const parsed = diagnosisSchema.safeParse(report?.result);
  const active = report?.status === "RUNNING" || report?.status === "QUEUED";
  const canRequest = config.mode !== "disabled" && !active &&
    (report?.status !== "COMPLETED" || report.profile !== config.profile);
  return (
    <section className="audit-report diagnosis-section" aria-labelledby="diagnosis-summary">
      <h2 id="diagnosis-summary">Resumo executivo</h2>
      {report?.mode === "simulated" && <p className="diagnosis-provenance"><strong>Análise simulada</strong> · Demonstração com respostas controladas</p>}
      {active && <p role="status">{report.status === "QUEUED" ? "Análise aguardando processamento." : "Análise em andamento."}</p>}
      {queueError && <p role="alert" className="notice notice-error">Não foi possível solicitar o diagnóstico. Tente novamente mais tarde.</p>}
      {report?.error && <p role="status">{diagnosisErrorText[report.error]}</p>}
      {parsed.success && (
        <>
          <p><strong>{assessment[parsed.data.assessment]}</strong>{report?.finishedAt && <> · {auditDate(report.finishedAt)}</>}</p>
          <p>{parsed.data.summary}</p>
          {parsed.data.problems.length > 0 && (
            <details className="category-report">
              <summary>Achados que fundamentam o resumo</summary>
              <ul className="diagnosis-limits">{parsed.data.problems.map((ref) => <li key={ref}>{report?.evidenceLabels?.[ref]} <small>{ref}</small></li>)}</ul>
            </details>
          )}
        </>
      )}
      {!report && <p>{config.mode === "disabled" ? "Análise inteligente desativada." : "Diagnóstico ainda não solicitado."}</p>}
      {canRequest && (
        <form action={requestDiagnosis} className="diagnosis-request">
          <input type="hidden" name="auditId" value={auditId} />
          <input type="hidden" name="requestKey" value={randomUUID()} />
          <button className="button button-outline">
            {config.mode === "simulated" ? "Solicitar análise simulada" : "Solicitar diagnóstico"}
          </button>
        </form>
      )}
    </section>
  );
}

function RecommendationView({ item, labels }: { item: Recommendation; labels: Record<string, string> }) {
  return (
    <li>
      <h4>{item.title}</h4>
      <p className="finding-source">{categoryNames[item.category]} · {item.kind === "grounded" ? "Apoiada por achado técnico" : "Sugestão interpretativa"}</p>
      <p>{item.reason}</p>
      <details className="category-report">
        <summary>Como implementar e ver evidências</summary>
        <p>{item.correction}</p>
        {item.complexity !== "unknown" && <p>Complexidade estimada · {complexity[item.complexity]}</p>}
        <ul className="diagnosis-limits">{item.references.map((ref) => <li key={ref}>{labels[ref]} <small>{ref}</small></li>)}</ul>
      </details>
    </li>
  );
}

export function DiagnosisInterpretations({ report }: { report: Report }) {
  const parsed = diagnosisSchema.safeParse(report?.result);
  if (!parsed.success) return null;
  const { recommendations } = parsed.data;
  const labels = report?.evidenceLabels ?? {};
  const visual = recommendations.filter((item) => item.category === "ui_ux");
  const commercial = recommendations.filter((item) => item.category === "conversion");
  return (
    <>
      <section className="audit-report diagnosis-section">
        <h2>Análise visual e recomendações comerciais</h2>
        <p>Sugestões interpretativas baseadas nas capturas e nos sinais coletados.</p>
        {([["Interface e experiência", visual], ["Comunicação e conversão", commercial]] as const).map(([title, items]) => (
          <details className="category-report" key={title}>
            <summary>{title}</summary>
            {items.length > 0
              ? <ul className="findings">{items.map((item) => <RecommendationView key={item.title} item={item} labels={labels} />)}</ul>
              : <p>Evidências insuficientes para recomendações nesta categoria.</p>}
          </details>
        ))}
      </section>
    </>
  );
}

export function DiagnosisPlan({ report }: { report: Report }) {
  const parsed = diagnosisSchema.safeParse(report?.result);
  if (!parsed.success) return null;
  const { recommendations, limitations } = parsed.data;
  const labels = report?.evidenceLabels ?? {};
  return (
    <>
      <section className="audit-report diagnosis-section" id="plano-de-acao" aria-labelledby="action-plan-title">
        <h2 id="action-plan-title">Plano de ação</h2>
        {report?.mode === "simulated" && <p className="diagnosis-provenance"><strong>Análise simulada</strong></p>}
        {recommendations.length === 0 && <p>As evidências disponíveis não sustentam um plano de ação.</p>}
        {(Object.keys(priorities) as (keyof typeof priorities)[]).map((priority) => {
          const items = recommendations.filter((item) => item.priority === priority);
          if (items.length === 0) return null;
          return (
            <div className="diagnosis-priority" key={priority}>
              <h3>Prioridade {priorities[priority].toLowerCase()}</h3>
              <ul className="findings">{items.map((item) =>
                item.category === "ui_ux" || item.category === "conversion"
                  ? <li key={item.title}><h4>{item.title}</h4><p className="finding-source">{categoryNames[item.category]} · Sugestão interpretativa</p></li>
                  : <RecommendationView key={item.title} item={item} labels={labels} />
              )}</ul>
            </div>
          );
        })}
        <details className="category-report">
          <summary>Limitações do diagnóstico</summary>
          <ul className="diagnosis-limits">{limitations.map((line) => <li key={line}>{line}</li>)}</ul>
        </details>
      </section>
    </>
  );
}
