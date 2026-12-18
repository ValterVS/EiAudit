import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { findOwnedAudit } from "@eiaudit/database";
import { latestDiagnosis } from "@eiaudit/database/diagnosis";
import { diagnosisConfig } from "@eiaudit/shared/diagnosis-config";
import { auditResultSchema, type AuditErrorCode } from "@eiaudit/shared";
import { auditDate, auditStatusLabel } from "../../../../components/audit-history";
import { AuditRefresh } from "../../../../components/audit-refresh";
import { AuditResultView, AuditScreenshots } from "../../../../components/audit-result";
import { DiagnosisInterpretations, DiagnosisPlan, DiagnosisSummary } from "../../../../components/diagnosis-report";
import { requireSession } from "../../../../lib/session";
import { cancelAudit, deleteAudit } from "../../../audit-action";

export const metadata: Metadata = { title: "Detalhes da auditoria" };

const failureText: Partial<Record<AuditErrorCode, string>> = {
  SANDBOX_UNAVAILABLE: "A sandbox do navegador não pôde ser confirmada.",
  RESOURCE_LIMITS_UNAVAILABLE: "O ambiente não aplica os limites de recursos exigidos.",
  EXECUTOR_UNAVAILABLE: "O executor isolado está indisponível.",
  POLICY_BLOCKED: "A execução foi interrompida pela política de segurança.",
  TIMEOUT: "O prazo de processamento se esgotou.",
  CHECK_UNAVAILABLE: "As verificações essenciais ficaram indisponíveis.",
};

export default async function AuditPage({ params, searchParams }: {
  params: Promise<{ id: string }>; searchParams: Promise<{ cancel?: string; diagnosis?: string; delete?: string }>;
}) {
  const [{ user }, { id }, query] = await Promise.all([requireSession(), params, searchParams]);
  const audit = await findOwnedAudit(user.id, id);
  if (!audit) notFound();
  const active = Boolean(audit.fixture && (audit.status === "QUEUED" || audit.status === "RUNNING"));
  const result = auditResultSchema.safeParse(audit.result);
  const config = diagnosisConfig();
  const report = result.success ? await latestDiagnosis(user.id, id) : undefined;
  const processingReport = report?.status === "RUNNING" || report?.status === "QUEUED";
  return (
    <>
      <Link className="text-link breadcrumb" href="/audits">← Histórico</Link>
      <div className="page-heading">
        <div><h1>{result.success ? "Relatório da auditoria" : "Detalhes da auditoria"}</h1><p className="audit-address">{audit.requestedUrl}</p></div>
        {active && (
          <form action={cancelAudit}>
            <input type="hidden" name="auditId" value={id} />
            <button className="button button-outline">Cancelar auditoria</button>
          </form>
        )}
      </div>
      <dl className="audit-details">
        {audit.finalUrl && audit.finalUrl !== audit.requestedUrl && <div><dt>URL final</dt><dd className="audit-address">{audit.finalUrl}</dd></div>}
        <div><dt>Estado</dt><dd aria-live="polite">{auditStatusLabel(audit.status)}</dd></div>
        <div><dt>Criada em</dt><dd>{auditDate(audit.createdAt)}</dd></div>
      </dl>
      {(active || processingReport) && <AuditRefresh />}
      {query.cancel === "unavailable" && <p className="notice notice-error">O cancelamento está temporariamente indisponível.</p>}
      {audit.status === "FAILED" && (
        <p className="notice notice-error">{(audit.errorCode && failureText[audit.errorCode]) || "A auditoria terminou com falha."}</p>
      )}
      {audit.status === "PARTIAL" && <p className="notice">Algumas verificações ou capturas ficaram indisponíveis.</p>}
      {result.success && (
        <>
          <DiagnosisSummary auditId={id} config={config} report={report} queueError={query.diagnosis === "unavailable"} />
          <AuditResultView result={result.data} />
          <DiagnosisInterpretations report={report} />
          <AuditScreenshots id={id} screenshots={audit.screenshots} />
          <DiagnosisPlan report={report} />
          <section className="audit-report diagnosis-section">
            <h2>Exportação</h2>
            <a className="button button-outline diagnosis-request" href={`/api/audits/${id}/pdf`}>Exportar relatório em PDF</a>
          </section>
        </>
      )}
      {query.delete === "unavailable" && <p role="status">A exclusão está indisponível. Aguarde o fim do processamento e tente novamente.</p>}
      {["COMPLETED", "PARTIAL", "FAILED", "CANCELLED"].includes(audit.status) && !processingReport && (
        <details className="audit-report diagnosis-section">
          <summary>Excluir auditoria</summary>
          <p>Exclui este relatório, as capturas e o diagnóstico.</p>
          <form className="diagnosis-request" action={deleteAudit}>
            <input type="hidden" name="auditId" value={id} />
            <button className="button button-outline">Confirmar exclusão</button>
          </form>
        </details>
      )}
    </>
  );
}
