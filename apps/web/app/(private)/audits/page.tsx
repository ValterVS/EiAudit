import type { Metadata } from "next";
import { listOwnedAudits } from "@eiaudit/database";
import { AuditHistory, NewAuditLink } from "../../../components/audit-history";
import { requireSession } from "../../../lib/session";

export const metadata: Metadata = { title: "Histórico" };

export default async function AuditsPage() {
  const { user } = await requireSession();
  const audits = await listOwnedAudits(user.id);
  return (
    <>
      <div className="page-heading">
        <div><h1>Histórico</h1><p>Consulte as auditorias da sua conta.</p></div>
        <NewAuditLink />
      </div>
      <AuditHistory audits={audits} />
    </>
  );
}
