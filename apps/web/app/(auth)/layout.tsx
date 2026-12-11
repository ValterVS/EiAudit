import type { ReactNode } from "react";
import { redirect } from "next/navigation";
import { SiteHeader } from "../../components/shell";
import { getSession } from "../../lib/session";

export const dynamic = "force-dynamic";

export default async function AuthLayout({ children }: { children: ReactNode }) {
  if (await getSession()) redirect("/dashboard");
  return (
    <>
      <SiteHeader />
      <main id="conteudo" className="wrap auth-area">{children}</main>
    </>
  );
}
