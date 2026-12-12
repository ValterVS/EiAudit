"use server";

import { redirect } from "next/navigation";
import { auditQueueProducer } from "@eiaudit/database/audit-work";
import { submitDiagnosis } from "@eiaudit/database/diagnosis";
import { auditIdSchema } from "@eiaudit/shared";
import { diagnosisConfig } from "@eiaudit/shared/diagnosis-config";
import { requireSession } from "../lib/session";

export async function requestDiagnosis(form: FormData) {
  const { user } = await requireSession();
  const id = auditIdSchema.safeParse(form.get("auditId"));
  const key = auditIdSchema.safeParse(form.get("requestKey"));
  if (!id.success || !key.success) return;
  const url = `/audits/${id.data}`;
  const config = diagnosisConfig();
  if (config.mode === "disabled") redirect(url);
  let accepted: string | undefined;
  try {
    accepted = await submitDiagnosis(user.id, id.data, key.data, config, await auditQueueProducer());
  } catch {
    // Keep infrastructure details on the server.
  }
  redirect(accepted ? url : `${url}?diagnosis=unavailable`);
}
