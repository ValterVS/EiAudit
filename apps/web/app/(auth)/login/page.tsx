import type { Metadata } from "next";
import { AuthForm } from "../../../components/auth-form";

export const metadata: Metadata = { title: "Entrar" };

export default function LoginPage() {
  return (
    <section className="auth-panel">
      <h1>Entrar</h1>
      <p>Acesse seu painel e o histórico de auditorias.</p>
      <AuthForm />
    </section>
  );
}
