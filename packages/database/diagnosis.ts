import { and, desc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { fromDrizzle, type PgBoss } from "pg-boss";
import { auditIdSchema } from "@eiaudit/shared";
import { diagnosisVersion, promptVersion, reportQueue, type Diagnosis, type DiagnosisError, type ProviderUsage } from "@eiaudit/shared/diagnosis";
import { meteredCost, type DiagnosisConfig, type LiveConfig } from "@eiaudit/shared/diagnosis-config";
import { getDatabase } from "./index";
import { audits, reportDiagnoses, reportSpending } from "./schema";

type ActiveConfig = Exclude<DiagnosisConfig, { mode: "disabled" }>;
const activeStates = ["QUEUED", "RUNNING"] as const;

export async function latestDiagnosis(ownerId: string, auditId: string, db = getDatabase()) {
  if (!auditIdSchema.safeParse(auditId).success) return undefined;
  const [report] = await db.select({ report: reportDiagnoses }).from(reportDiagnoses)
    .innerJoin(audits, eq(audits.id, reportDiagnoses.auditId))
    .where(and(eq(audits.ownerId, ownerId), eq(reportDiagnoses.auditId, auditId)))
    .orderBy(desc(reportDiagnoses.createdAt), desc(reportDiagnoses.id)).limit(1);
  return report?.report;
}

export async function submitDiagnosis(ownerId: string, auditId: string, key: string, config: ActiveConfig, queue: PgBoss, db = getDatabase()) {
  if (!auditIdSchema.safeParse(auditId).success || !auditIdSchema.safeParse(key).success) return;
  return db.transaction(async (tx) => {
    const [owned] = await tx.select({ id: audits.id }).from(audits).where(and(
      eq(audits.ownerId, ownerId), eq(audits.id, auditId), isNotNull(audits.fixture), isNotNull(audits.result),
      inArray(audits.status, ["PARTIAL", "COMPLETED"]),
    )).for("update");
    if (!owned) return;
    const [existing] = await tx.select({ id: reportDiagnoses.id }).from(reportDiagnoses).where(and(
      eq(reportDiagnoses.auditId, auditId),
      sql`(${reportDiagnoses.requestKey} = ${key} or ${reportDiagnoses.status} in ('QUEUED','RUNNING') or
        (${reportDiagnoses.status} = 'COMPLETED' and ${reportDiagnoses.profile} = ${config.profile}))`,
    )).limit(1);
    if (existing) return existing.id;

    const [created] = await tx.insert(reportDiagnoses).values({
      auditId, requestKey: key, profile: config.profile, provider: config.provider, mode: config.mode, model: config.model,
      version: diagnosisVersion, prompt: promptVersion,
    }).returning({ id: reportDiagnoses.id });
    const job = await queue.send(reportQueue, { version: diagnosisVersion, reportId: created.id }, {
      id: created.id, db: fromDrizzle(tx, sql),
    });
    if (!job) throw new Error("DIAGNOSIS_QUEUE_UNAVAILABLE");
    return created.id;
  });
}

export async function claimDiagnosis(id: string, db = getDatabase()) {
  const [report] = await db.update(reportDiagnoses).set({ status: "RUNNING", startedAt: new Date() })
    .where(and(eq(reportDiagnoses.id, id), eq(reportDiagnoses.status, "QUEUED"))).returning();
  if (!report) return;
  const [audit] = await db.select({ ownerId: audits.ownerId }).from(audits).where(eq(audits.id, report.auditId));
  if (!audit) return;
  return { ...report, ownerId: audit.ownerId };
}

export function settleDiagnosis(id: string, outcome: {
  status: "COMPLETED" | "FAILED" | "UNAVAILABLE";
  attempts: number; durationMs: number; result?: Diagnosis; evidenceLabels?: Record<string, string>; error?: DiagnosisError;
}, db = getDatabase()) {
  return db.update(reportDiagnoses).set({ ...outcome, finishedAt: new Date() })
    .where(and(eq(reportDiagnoses.id, id), eq(reportDiagnoses.status, "RUNNING")));
}

export function expireDiagnoses(db = getDatabase()) {
  return db.update(reportDiagnoses).set({ status: "UNAVAILABLE", error: "INTERRUPTED", finishedAt: new Date() })
    .where(and(inArray(reportDiagnoses.status, activeStates),
      sql`coalesce(${reportDiagnoses.startedAt}, ${reportDiagnoses.createdAt}) < now() - interval '15 minutes'`));
}

export async function reserveDiagnosis(config: LiveConfig, reportId: string, ownerId: string, attempt: number, db = getDatabase()) {
  return db.transaction(async (tx) => {
    // Every reservation and reconciliation shares this PostgreSQL transaction lock.
    await tx.execute(sql`select pg_advisory_xact_lock(3257196321::bigint)`);
    const [current] = await tx.select({ id: reportDiagnoses.id }).from(reportDiagnoses)
      .innerJoin(audits, eq(reportDiagnoses.auditId, audits.id)).where(and(
        eq(reportDiagnoses.id, reportId), eq(audits.ownerId, ownerId), eq(reportDiagnoses.status, "RUNNING"),
        eq(reportDiagnoses.mode, "live"), eq(reportDiagnoses.profile, config.profile),
      )).for("update", { of: reportDiagnoses });
    if (!current) return false;
    const charged = sql`coalesce(${reportSpending.actualNanos}, ${reportSpending.reservedNanos})`;
    const [sums] = await tx.select({
      exceeded: sql<boolean>`coalesce(bool_or(${reportSpending.countingMismatch} or ${reportSpending.actualNanos} > ${reportSpending.reservedNanos}), false)`,
      total: sql<string>`coalesce(sum(${charged}), 0)::text`,
      account: sql<string>`coalesce(sum(${charged}) filter (where ${reportSpending.ownerId} = ${ownerId}
        and ${reportSpending.createdAt} >= date_trunc('day', now(), 'UTC')), 0)::text`,
      report: sql<string>`coalesce(sum(${charged}) filter (where ${reportSpending.reportId} = ${reportId}), 0)::text`,
    }).from(reportSpending);
    if (sums.exceeded || BigInt(sums.total) + config.reservation > config.globalNanos ||
      BigInt(sums.account) + config.reservation > config.dailyNanos ||
      BigInt(sums.report) + config.reservation > config.analysisNanos) return false;
    const [inserted] = await tx.insert(reportSpending)
      .values({ reportId, ownerId, attempt, reservedNanos: config.reservation })
      .onConflictDoNothing().returning({ attempt: reportSpending.attempt });
    return Boolean(inserted);
  });
}

export async function reconcileDiagnosis(config: LiveConfig, reportId: string, attempt: number, usage: ProviderUsage | undefined, db = getDatabase(), countingMismatch = false) {
  if (!usage) return true; // A request with unknown billing keeps its full reservation.
  const actualNanos = meteredCost(config, usage);
  await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(3257196321::bigint)`);
    await tx.update(reportSpending).set({ actualNanos, usage, countingMismatch, accountedAt: new Date() }).where(and(
      eq(reportSpending.reportId, reportId), eq(reportSpending.attempt, attempt), isNull(reportSpending.accountedAt),
    ));
  });
  return !countingMismatch && usage.input <= config.inputTokens && usage.output <= config.outputTokens;
}
