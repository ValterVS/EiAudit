import Link from "next/link";
import { SiteHeader } from "../components/shell";

export default function NotFound() {
  return (
    <>
      <SiteHeader />
      <main id="conteudo" className="wrap workspace">
        <section className="empty-state">
          <h1>Página indisponível</h1>
          <p>Confira o endereço ou volte à página inicial.</p>
          <Link className="text-link" href="/">Voltar ao início</Link>
        </section>
      </main>
    </>
  );
}
