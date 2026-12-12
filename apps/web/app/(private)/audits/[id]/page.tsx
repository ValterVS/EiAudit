import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { findOwnedAudit } from "@eiaudit/database";
import { auditResultSchema, type AuditErrorCode } from "@eiaudit/shared";
import { auditDate, auditStatusLabel } from "../../../../components/audit-history";
import { AuditRefresh } from "../../../../components/audit-refresh";
import { AuditResultView } from "../../../../components/audit-result";
import { requireSession } from "../../../../lib/session";
import { cancelAudit } from "../../../audit-action";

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
  params: Promise<{ id: string }>; searchParams: Promise<{ cancel?: string }>;
}) {
  const [{ user }, { id }, query] = await Promise.all([requireSession(), params, searchParams]);
  const audit = await findOwnedAudit(user.id, id);
  if (!audit) notFound();
  const active = Boolean(audit.fixture && (audit.status === "QUEUED" || audit.status === "RUNNING"));
  const result = auditResultSchema.safeParse(audit.result);
  return (
    <>
      <Link className="text-link breadcrumb" href="/audits">← Histórico</Link>
      <div className="page-heading">
        <h1>Detalhes da auditoria</h1>
        {active && (
          <form action={cancelAudit}>
            <input type="hidden" name="auditId" value={id} />
            <button className="button button-outline">Cancelar auditoria</button>
          </form>
        )}
      </div>
      <dl className="audit-details">
        <div><dt>URL solicitada</dt><dd className="audit-address">{audit.requestedUrl}</dd></div>
        <div><dt>Estado</dt><dd aria-live="polite">{auditStatusLabel(audit.status)}</dd></div>
        <div><dt>Criada em</dt><dd>{auditDate(audit.createdAt)}</dd></div>
      </dl>
      {active && <AuditRefresh />}
      {query.cancel === "unavailable" && <p className="notice notice-error">O cancelamento está temporariamente indisponível.</p>}
      {audit.status === "FAILED" && (
        <p className="notice notice-error">{(audit.errorCode && failureText[audit.errorCode]) || "A auditoria terminou com falha."}</p>
      )}
      {audit.status === "PARTIAL" && <p className="notice">Algumas verificações ou capturas ficaram indisponíveis.</p>}
      {result.success && <AuditResultView result={result.data} id={id} screenshots={audit.screenshots} />}
    </>
  );
}
