import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { findOwnedAudit } from "@eiaudit/database";
import { auditDate, auditStatusLabel } from "../../../../components/audit-history";
import { requireSession } from "../../../../lib/session";

export const metadata: Metadata = { title: "Detalhes da auditoria" };

export default async function AuditPage({ params }: { params: Promise<{ id: string }> }) {
  const [{ user }, { id }] = await Promise.all([requireSession(), params]);
  const audit = await findOwnedAudit(user.id, id);
  if (!audit) notFound();
  return (
    <>
      <Link className="text-link breadcrumb" href="/audits">← Histórico</Link>
      <div className="page-heading"><h1>Detalhes da auditoria</h1></div>
      <dl className="audit-details">
        <div><dt>URL solicitada</dt><dd className="audit-address">{audit.requestedUrl}</dd></div>
        <div><dt>Estado</dt><dd>{auditStatusLabel(audit.status)}</dd></div>
        <div><dt>Criada em</dt><dd>{auditDate(audit.createdAt)}</dd></div>
      </dl>
    </>
  );
}
