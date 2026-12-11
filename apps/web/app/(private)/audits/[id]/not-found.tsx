import Link from "next/link";

export default function AuditNotFound() {
  return (
    <section className="empty-state">
      <h1>Auditoria indisponível</h1>
      <p>Não foi possível localizar esta auditoria na sua conta.</p>
      <Link className="text-link" href="/audits">Voltar ao histórico</Link>
    </section>
  );
}
