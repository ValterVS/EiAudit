"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { auditQueueProducer, cancelOwnedAudit, submitAudit } from "@eiaudit/database/audit-work";
import { deleteOwnedAudit } from "@eiaudit/database/retention";
import { maxAuditUrlLength, validateAuditUrl } from "@eiaudit/security";
import { auditIdSchema, auditRequestSchema } from "@eiaudit/shared";
import { controlledMode, fixtureForUrl } from "@eiaudit/shared/controlled";
import { requireSession } from "../lib/session";

export type AuditFormState =
  | { status: "idle" }
  | { status: "invalid" | "unavailable"; message: string };

const unavailable: AuditFormState = {
  status: "unavailable",
  message: "O motor de auditoria está temporariamente indisponível. Nenhuma auditoria foi iniciada.",
};

function readUrl(form: FormData) {
  const value = form.get("url");
  return validateAuditUrl(typeof value === "string" ? value : "");
}

export async function checkAuditUrl(_state: AuditFormState, form: FormData): Promise<AuditFormState> {
  const normalized = readUrl(form);
  if (!normalized.ok) return { status: "invalid", message: normalized.message };
  if (!auditRequestSchema.safeParse({ version: 1, url: normalized.url }).success) {
    return { status: "invalid", message: `Informe uma URL válida de até ${maxAuditUrlLength} caracteres.` };
  }
  if (!controlledMode()) return unavailable;
  const fixture = fixtureForUrl(normalized.url);
  if (!fixture) return { status: "unavailable", message: "A execução está limitada às páginas de teste do EiAudit." };
  redirect(`/audits/new?fixture=${fixture}`);
}

export async function requestAudit(_state: AuditFormState, form: FormData): Promise<AuditFormState> {
  const { user } = await requireSession();
  const normalized = readUrl(form);
  if (!normalized.ok) return { status: "invalid", message: normalized.message };
  if (!controlledMode()) return unavailable;

  const fixture = fixtureForUrl(normalized.url);
  if (!fixture) return { status: "invalid", message: "Informe uma das URLs de teste autorizadas." };
  const key = auditIdSchema.safeParse(form.get("requestKey"));
  if (!key.success) return { status: "unavailable", message: "Recarregue a página antes de solicitar outra auditoria." };

  let submission: Awaited<ReturnType<typeof submitAudit>>;
  try {
    submission = await submitAudit(user.id, fixture, key.data, await auditQueueProducer());
  } catch {
    return { status: "unavailable", message: "A fila não está disponível agora. Tente novamente mais tarde." };
  }

  if (submission.status === "accepted") {
    revalidatePath("/audits");
    redirect(`/audits/${submission.id}`);
  }
  const messages = {
    active: "Já existe uma auditoria ativa nesta conta. Consulte o histórico.",
    limit: "O limite de quatro auditorias por hora foi atingido. Tente novamente mais tarde.",
    invalid: "Não foi possível registrar esta solicitação.",
    credits: "Saldo insuficiente para solicitar uma auditoria.",
  };
  return { status: "unavailable", message: messages[submission.status] };
}

export async function cancelAudit(form: FormData) {
  const { user } = await requireSession();
  const id = auditIdSchema.safeParse(form.get("auditId"));
  if (!id.success) return;
  try {
    await cancelOwnedAudit(user.id, id.data, await auditQueueProducer());
  } catch {
    redirect(`/audits/${id.data}?cancel=unavailable`);
  }
  revalidatePath("/audits");
  redirect(`/audits/${id.data}`);
}

export async function deleteAudit(form: FormData) {
  const { user } = await requireSession();
  const id = auditIdSchema.safeParse(form.get("auditId"));
  if (!id.success) return;
  let removed = false;
  try {
    removed = await deleteOwnedAudit(user.id, id.data);
  } catch {
    // Preserve the report page and keep database details private.
  }
  if (!removed) redirect(`/audits/${id.data}?delete=unavailable`);
  revalidatePath("/audits");
  revalidatePath("/dashboard");
  redirect("/audits");
}
