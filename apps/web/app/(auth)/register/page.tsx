import type { Metadata } from "next";
import { AuthForm } from "../../../components/auth-form";

export const metadata: Metadata = { title: "Criar conta" };

export default function RegisterPage() {
  return (
    <section className="auth-panel">
      <h1>Criar conta</h1>
      <p>Crie seu espaço privado no EiAudit.</p>
      <AuthForm register />
    </section>
  );
}
