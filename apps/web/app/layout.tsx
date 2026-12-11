import type { Metadata } from "next";
import type { ReactNode } from "react";
import "@fontsource-variable/dm-sans/wght.css";
import "@fontsource-variable/geist-mono/wght.css";
import { SiteFooter } from "../components/shell";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "EiAudit — Auditoria de websites", template: "%s | EiAudit" },
  description: "Descubra problemas no seu site, entenda suas prioridades e saiba como corrigir.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="pt-BR">
      <body>
        <a href="#conteudo" className="skip-link">Ir para o conteúdo</a>
        {children}
        <SiteFooter />
      </body>
    </html>
  );
}
