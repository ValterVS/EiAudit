import { creditBalance, creditHistory, readAuditCreditCost } from "@eiaudit/database/credits";
import { requireSession } from "../../../lib/session";
import { revokeOtherSessions } from "../../account-action";

const labels = {
  grant: "Concessão do operador",
  reserve: "Reserva para auditoria",
  consume: "Consumo confirmado",
  refund: "Reserva devolvida",
};

export default async function AccountPage({ searchParams }: { searchParams: Promise<{ sessions?: string }> }) {
  const [{ user }, feedback] = await Promise.all([requireSession(), searchParams]);
  const [balance, movements] = await Promise.all([creditBalance(user.id), creditHistory(user.id)]);
  const cost = readAuditCreditCost();

  return (
    <>
      <div className="page-heading"><div><h1>Conta</h1><p>{user.email}</p></div></div>
      <section className="audit-report diagnosis-section">
        <h2>Créditos</h2>
        <p><strong>{balance}</strong> {balance === 1 ? "crédito disponível" : "créditos disponíveis"}</p>
        <p>{cost === undefined ? "Solicitação de auditorias indisponível." :
          cost ? `${cost} por auditoria entregue. Falha ou cancelamento devolve a reserva.` :
            "As páginas de teste deste ambiente não consomem créditos."}</p>
        <p>Limite de uma auditoria ativa e quatro solicitações por hora.</p>
        {movements.length > 0 && (
          <ul className="audit-list">
            {movements.map(({ kind, delta, createdAt, id }) => (
              <li className="credit-movement" key={id}>
                <span>{labels[kind]} · {createdAt.toLocaleDateString("pt-BR", { timeZone: "UTC" })}</span>
                <strong>{delta > 0 ? `+${delta}` : delta}</strong>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="audit-report diagnosis-section">
        <h2>Sessões</h2>
        <form className="diagnosis-request" action={revokeOtherSessions}>
          <button className="button button-outline">Encerrar outras sessões</button>
        </form>
        {feedback.sessions === "ended" && <p role="status">As outras sessões foram encerradas.</p>}
        {feedback.sessions === "unavailable" && <p role="status">Não foi possível encerrar as sessões.</p>}
      </section>
    </>
  );
}
