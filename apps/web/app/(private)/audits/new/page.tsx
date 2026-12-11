import { randomUUID } from "node:crypto";
import type { Metadata } from "next";
import Link from "next/link";
import { controlledFixtures, controlledMode, fixtureSchema } from "@eiaudit/shared/controlled";
import { UrlForm } from "../../../../components/url-form";

export const metadata: Metadata = { title: "Nova auditoria" };

export default async function NewAuditPage({ searchParams }: {
  searchParams: Promise<{ fixture?: string }>;
}) {
  const allowed = controlledMode();
  const { fixture } = await searchParams;
  const selected = fixtureSchema.safeParse(fixture);
  const initialUrl = allowed && selected.success ? controlledFixtures[selected.data] : undefined;
  return (
    <>
      <Link className="text-link breadcrumb" href="/audits">← Histórico</Link>
      <div className="page-heading"><div><h1>Nova auditoria</h1><p>Valide o endereço público da página que deseja analisar.</p></div></div>
      <div className="new-form-panel">
        <UrlForm key={initialUrl} requestKey={randomUUID()} initialUrl={initialUrl} />
      </div>
      {allowed && (
        <section className="audit-fixtures">
          <h2>Páginas disponíveis para teste</h2>
          <p>Uma auditoria ativa por conta, com até quatro solicitações por hora.</p>
          <ul>
            <li><Link className="text-link" href="?fixture=baseline">Página de referência</Link></li>
            <li><Link className="text-link" href="?fixture=issues">Página com problemas conhecidos</Link></li>
          </ul>
        </section>
      )}
    </>
  );
}
