import Image from "next/image";
import Link from "next/link";
import { Logout } from "./auth-form";

export function SiteHeader({ privateArea = false }: { privateArea?: boolean }) {
  return (
    <header className="site-header">
      <div className="wrap header-row">
        <Link className="brand" href={privateArea ? "/dashboard" : "/"} aria-label="EiAudit — início">
          <Image src="/brand/wordmark.svg" alt="" width={136} height={40} priority />
        </Link>
        <nav aria-label="Navegação principal">
          {privateArea ? (
            <>
              <Link href="/dashboard">Painel</Link>
              <Link href="/audits">Histórico</Link>
              <Link href="/account">Conta</Link>
              <Logout />
            </>
          ) : (
            <>
              <Link className="about-link" href="/#escopo">O que analisamos</Link>
              <Link className="button button-outline header-button" href="/login">Entrar</Link>
            </>
          )}
        </nav>
      </div>
    </header>
  );
}

export function SiteFooter() {
  return (
    <footer className="site-footer">
      <div className="wrap footer-row">
        <Link className="footer-brand" href="/">EiAudit</Link>
        <span>Auditoria inteligente de websites</span>
      </div>
    </footer>
  );
}
