import type { Metadata } from "next";
import Link from "next/link";
import { UrlForm } from "../../../../components/url-form";

export const metadata: Metadata = { title: "Nova auditoria" };

export default function NewAuditPage() {
  return (
    <>
      <Link className="text-link breadcrumb" href="/audits">← Histórico</Link>
      <div className="page-heading"><div><h1>Nova auditoria</h1><p>Valide o endereço público da página que deseja analisar.</p></div></div>
      <div className="new-form-panel"><UrlForm /></div>
    </>
  );
}
