import type { ReactNode } from "react";
import { SiteHeader } from "../../components/shell";
import { requireSession } from "../../lib/session";

export const dynamic = "force-dynamic";

export default async function PrivateLayout({ children }: { children: ReactNode }) {
  await requireSession();
  return (
    <>
      <SiteHeader privateArea />
      <main id="conteudo" className="wrap workspace">{children}</main>
    </>
  );
}
