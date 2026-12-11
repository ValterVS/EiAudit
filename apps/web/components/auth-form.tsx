"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import type { FormEvent } from "react";
import { useState } from "react";
import { createAuthClient } from "better-auth/react";
import { signInSchema, signUpSchema } from "@eiaudit/shared/auth-input";
import { Icon } from "./icons";

const authClient = createAuthClient();

export function AuthForm({ register = false }: { register?: boolean }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [invalidField, setInvalidField] = useState<PropertyKey>();

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setError("");
    setInvalidField(undefined);
    const values = Object.fromEntries(new FormData(event.currentTarget));
    const parsed = (register ? signUpSchema : signInSchema).safeParse({
      ...values,
      email: typeof values.email === "string" ? values.email.trim() : values.email,
    });
    if (!parsed.success) {
      const [issue] = parsed.error.issues;
      setInvalidField(issue.path[0]);
      setError(issue.message);
      return;
    }

    setPending(true);
    try {
      const { email, password } = parsed.data;
      const result = register && "name" in parsed.data
        ? await authClient.signUp.email({ email, password, name: String(parsed.data.name) })
        : await authClient.signIn.email({ email, password });
      if (!result.error) {
        router.replace("/dashboard");
        router.refresh();
        return;
      }
      const status = result.error.status;
      if (status === 429) {
        setError("Muitas tentativas. Aguarde um minuto e tente novamente.");
      } else if (status >= 500) {
        setError("A autenticação está temporariamente indisponível.");
      } else {
        setError(register ? "Não foi possível criar a conta com esses dados." : "E-mail ou senha inválidos.");
      }
    } catch {
      setError("A autenticação está temporariamente indisponível.");
    } finally {
      setPending(false);
    }
  }

  return (
    <form className="auth-form" method="post" onSubmit={submit} noValidate>
      {register && (
        <label>Nome
          <input name="name" autoComplete="name" required maxLength={80} aria-invalid={invalidField === "name"}
            aria-describedby={invalidField === "name" ? "auth-feedback" : undefined} />
        </label>
      )}
      <label>E-mail
        <input name="email" type="email" autoComplete={register ? "email" : "username"} required maxLength={254}
          aria-invalid={invalidField === "email"} aria-describedby={invalidField === "email" ? "auth-feedback" : undefined} />
      </label>
      <div>
        <label>Senha
          <input name="password" type="password" autoComplete={register ? "new-password" : "current-password"}
            required maxLength={128} aria-invalid={invalidField === "password"}
            aria-describedby={invalidField === "password" ? "auth-feedback" : register ? "password-help" : undefined} />
        </label>
        {register && <span className="input-help" id="password-help">Use pelo menos 12 caracteres.</span>}
      </div>
      <div id="auth-feedback" aria-live="polite">
        {error && <p className="notice notice-error"><Icon name="info" size={18} /> {error}</p>}
      </div>
      <button type="submit" className="button button-primary" disabled={pending}>
        {pending ? "Aguarde…" : register ? "Criar conta" : "Entrar"} <Icon name="arrow" size={18} />
      </button>
      <p className="auth-alternate">
        {register ? "Já tem uma conta? " : "Ainda não tem conta? "}
        <Link href={register ? "/login" : "/register"}>{register ? "Entrar" : "Criar conta"}</Link>
      </p>
    </form>
  );
}

export function Logout() {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(false);

  async function logout() {
    setPending(true);
    setError(false);
    try {
      const result = await authClient.signOut();
      if (!result.error) {
        router.replace("/");
        router.refresh();
        return;
      }
      setError(true);
    } catch {
      setError(true);
    } finally {
      setPending(false);
    }
  }

  return (
    <span className="logout">
      <button type="button" className="button button-outline header-button" onClick={logout} disabled={pending}>
        {pending ? "Saindo…" : "Sair"}
      </button>
      {error && <span className="logout-error" role="alert">Não foi possível sair. Tente novamente.</span>}
    </span>
  );
}
