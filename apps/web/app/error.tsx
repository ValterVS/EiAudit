"use client";

import Link from "next/link";
import { SiteHeader } from "../components/shell";

export default function ErrorPage({ reset }: { reset: () => void }) {
  return (
    <>
      <SiteHeader />
      <main id="conteudo" className="wrap workspace">
        <section className="empty-state">
          <h1>Página temporariamente indisponível</h1>
          <p>Tente novamente ou volte à página inicial.</p>
          <button type="button" className="button button-primary" onClick={reset}>Tentar novamente</button>
          <Link className="text-link" href="/">Voltar ao início</Link>
        </section>
      </main>
    </>
  );
}
