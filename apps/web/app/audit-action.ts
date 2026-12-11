"use server";

import { maxAuditUrlLength, validateAuditUrl } from "@eiaudit/security";
import { auditRequestSchema } from "@eiaudit/shared";

export type AuditFormState =
  | { status: "idle" }
  | { status: "invalid" | "unavailable"; message: string };

export async function checkAuditUrl(_state: AuditFormState, form: FormData): Promise<AuditFormState> {
  const input = form.get("url");
  const result = validateAuditUrl(typeof input === "string" ? input : "");
  if (!result.ok) return { status: "invalid", message: result.message };
  if (!auditRequestSchema.safeParse({ version: 1, url: result.url }).success) {
    return { status: "invalid", message: `Informe uma URL válida de até ${maxAuditUrlLength} caracteres.` };
  }
  return {
    status: "unavailable",
    message: "O motor de auditoria está temporariamente indisponível. Nenhuma auditoria foi iniciada.",
  };
}
