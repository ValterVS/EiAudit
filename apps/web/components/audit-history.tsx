import Link from "next/link";
import type { listOwnedAudits } from "@eiaudit/database";
import type { AuditStatus } from "@eiaudit/shared";
import { Icon } from "./icons";

const dateFormatter = new Intl.DateTimeFormat("pt-BR", { dateStyle: "medium", timeZone: "UTC" });
const statusLabels: Record<AuditStatus, string> = {
  QUEUED: "Na fila", RUNNING: "Em andamento", COMPLETED: "Concluída",
  PARTIAL: "Parcial", FAILED: "Com falha", CANCELLED: "Cancelada",
};

export function auditDate(date: Date) {
  return dateFormatter.format(date);
}

export function auditStatusLabel(status: AuditStatus) {
  return statusLabels[status];
}

export function NewAuditLink() {
  return <Link className="button button-primary" href="/audits/new"><Icon name="plus" size={19} /> Nova auditoria</Link>;
}

export function AuditHistory({ audits }: { audits: Awaited<ReturnType<typeof listOwnedAudits>> }) {
  if (!audits.length) {
    return (
      <div className="empty-state">
        <span className="empty-icon"><Icon name="history" size={24} /></span>
        <h2>Nenhuma auditoria ainda</h2>
        <p>As auditorias que você solicitar ficarão disponíveis aqui.</p>
        <Link href="/audits/new" className="text-link">Validar uma URL <Icon name="arrow" size={17} /></Link>
      </div>
    );
  }
  return (
    <ul className="audit-list" aria-label="Auditorias">
      {audits.map((audit) => (
        <li key={audit.id}>
          <Link href={`/audits/${audit.id}`}>
            <span className="audit-address">{audit.requestedUrl}</span>
            <span className="audit-meta">{auditStatusLabel(audit.status)} · {auditDate(audit.createdAt)}</span>
            <Icon name="arrow" size={18} />
          </Link>
        </li>
      ))}
    </ul>
  );
}
