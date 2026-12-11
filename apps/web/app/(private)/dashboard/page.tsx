import type { Metadata } from "next";
import { listOwnedAudits } from "@eiaudit/database";
import { AuditHistory, NewAuditLink } from "../../../components/audit-history";
import { requireSession } from "../../../lib/session";

export const metadata: Metadata = { title: "Painel" };

export default async function DashboardPage() {
  const { user } = await requireSession();
  const audits = await listOwnedAudits(user.id);
  return (
    <>
      <div className="page-heading">
        <div><h1>Painel</h1><p>Acompanhe suas auditorias em um só lugar.</p></div>
        <NewAuditLink />
      </div>
      {audits.length > 0 && <h2 className="section-title">Auditorias recentes</h2>}
      <AuditHistory audits={audits} />
    </>
  );
}
