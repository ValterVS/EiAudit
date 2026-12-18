import { auditIdSchema } from "@eiaudit/shared";
import { and, eq, inArray, sql } from "drizzle-orm";
import { getDatabase } from "./index.ts";
import { audits, reportDiagnoses } from "./schema.ts";

const terminal = ["COMPLETED", "PARTIAL", "FAILED", "CANCELLED"] as const;
const pendingDiagnosis = sql`not exists (
  select 1 from ${reportDiagnoses} where ${reportDiagnoses.auditId} = ${audits.id}
  and ${reportDiagnoses.status} in ('QUEUED','RUNNING')
)`;

export function auditRetentionDays(environment = process.env) {
  const value = environment.EIAUDIT_RETENTION_DAYS;
  if (value === undefined || value === "") return undefined;
  if (!/^[1-9][0-9]{0,2}$/.test(value)) throw new Error("INVALID_AUDIT_RETENTION");
  return Number(value);
}

export async function deleteOwnedAudit(ownerId: string, id: string, db = getDatabase()) {
  if (!auditIdSchema.safeParse(id).success) return false;
  return db.transaction(async (tx) => {
    const [locked] = await tx.select({ id: audits.id }).from(audits)
      .where(and(eq(audits.id, id), eq(audits.ownerId, ownerId), inArray(audits.status, terminal))).for("update");
    if (!locked) return false;
    const removed = await tx.delete(audits).where(and(eq(audits.id, locked.id), pendingDiagnosis))
      .returning({ id: audits.id });
    return removed.length === 1;
  });
}

export async function purgeExpiredAudits(days: number, db = getDatabase()) {
  if (!Number.isInteger(days) || days < 1 || days > 999) throw new Error("INVALID_AUDIT_RETENTION");
  return db.transaction(async (tx) => {
    const selected = await tx.select({ id: audits.id }).from(audits).where(and(
      inArray(audits.status, terminal),
      sql`coalesce(${audits.finishedAt}, ${audits.createdAt}) < now() - make_interval(days => ${days})`,
      pendingDiagnosis,
    )).orderBy(audits.createdAt).limit(100).for("update", { skipLocked: true });
    if (!selected.length) return 0;
    const removed = await tx.delete(audits)
      .where(and(inArray(audits.id, selected.map(({ id }) => id)), pendingDiagnosis)).returning({ id: audits.id });
    return removed.length;
  });
}
