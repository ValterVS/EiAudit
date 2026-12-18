import { auditIdSchema, auditJobSchema, type AuditErrorCode } from "@eiaudit/shared";
import { reportQueue } from "@eiaudit/shared/diagnosis";
import {
  auditTimeoutSeconds, controlledFixtures, fixtureFinalUrl, executionSchema, maxResultBytes, maxScreenshotBytes, viewports,
  type AuditExecution, type Fixture, type Viewport,
} from "@eiaudit/shared/controlled";
import { readDatabaseEnv } from "@eiaudit/shared/env";
import { and, eq, inArray, lt, sql } from "drizzle-orm";
import { fromDrizzle, PgBoss } from "pg-boss";
import { creditBalance, readAuditCreditCost, recordAuditReservation, settleAuditCredit } from "./credits";
import { getDatabase } from "./index";
import { auditScreenshots, audits, creditMovements, user } from "./schema";

export const auditQueue = "controlled-audit-v1";
export const maxAttempts = 2;
export const auditsPerHour = 4;
const active = ["QUEUED", "RUNNING"] as const;

export async function openAuditQueue(connectionString: string, worker = false, name = auditQueue) {
  const queue = new PgBoss({ connectionString, migrate: worker, supervise: worker, schedule: false, max: 3 });
  queue.on("error", () => console.error("Fila de auditorias temporariamente indisponível."));
  try {
    await queue.start();
    if (worker) {
      await queue.createQueue(name, {
        retryLimit: name === reportQueue ? 0 : maxAttempts - 1,
        retryDelay: 10,
        expireInSeconds: auditTimeoutSeconds + 15,
        retentionSeconds: 900,
        heartbeatSeconds: 30,
      });
    }
    return queue;
  } catch (error) {
    await queue.stop().catch(() => {});
    throw error;
  }
}

let producer: Promise<PgBoss> | undefined;
export function auditQueueProducer() {
  producer ??= openAuditQueue(readDatabaseEnv().DATABASE_URL).catch((error: unknown) => {
    producer = undefined;
    throw error;
  });
  return producer;
}

type Submission =
  | { status: "accepted"; id: string }
  | { status: "active" | "limit" | "invalid" | "credits" };

export async function submitAudit(
  ownerId: string, fixture: Fixture, key: string, queue: PgBoss, db = getDatabase(), cost = readAuditCreditCost(),
): Promise<Submission> {
  if (!auditIdSchema.safeParse(key).success || cost === undefined || !Number.isInteger(cost) || cost < 0 || cost > 100) return { status: "invalid" };
  return db.transaction(async (tx) => {
    // Serialize the quota check and request creation for this owner.
    const [owner] = await tx.select({ id: user.id }).from(user).where(eq(user.id, ownerId)).for("update");
    if (!owner) return { status: "invalid" };
    const [existing] = await tx.select({ id: audits.id }).from(audits)
      .where(and(eq(audits.ownerId, ownerId), eq(audits.idempotencyKey, key)));
    if (existing) return { status: "accepted", id: existing.id };

    const [running] = await tx.select({ id: audits.id }).from(audits)
      .where(and(eq(audits.ownerId, ownerId), sql`${audits.fixture} is not null`, inArray(audits.status, active))).limit(1);
    if (running) return { status: "active" };
    const [recent] = await tx.select({
      count: sql<number>`count(*) filter (where ${creditMovements.createdAt} >= now() - interval '1 hour')::int`,
      usedKey: sql<boolean>`coalesce(bool_or(${creditMovements.requestKey} = ${key}), false)`,
    }).from(creditMovements).where(and(eq(creditMovements.ownerId, ownerId), eq(creditMovements.kind, "reserve")));
    if (recent.usedKey) return { status: "invalid" };
    if (recent.count >= auditsPerHour) return { status: "limit" };
    if (cost && await creditBalance(ownerId, tx) < cost) return { status: "credits" };

    const [record] = await tx.insert(audits)
      .values({ ownerId, fixture, requestedUrl: controlledFixtures[fixture], idempotencyKey: key })
      .returning({ id: audits.id });
    await recordAuditReservation(tx, { ownerId, auditId: record.id, requestKey: key, cost });
    const job = auditJobSchema.parse({ version: 1, auditId: record.id });
    const queued = await queue.send(auditQueue, job, { id: record.id, db: fromDrizzle(tx, sql) });
    if (!queued) throw new Error("AUDIT_QUEUE_WRITE_FAILED");
    return { status: "accepted", id: record.id };
  });
}

export async function cancelOwnedAudit(ownerId: string, id: string, queue: PgBoss, db = getDatabase()) {
  if (!auditIdSchema.safeParse(id).success) return false;
  return db.transaction(async (tx) => {
    const cancelled = await tx.update(audits)
      .set({ status: "CANCELLED", finishedAt: new Date(), updatedAt: new Date() })
      .where(and(
        eq(audits.id, id), eq(audits.ownerId, ownerId), sql`${audits.fixture} is not null`,
        inArray(audits.status, active),
      )).returning({ id: audits.id });
    if (!cancelled.length) return false;
    await queue.cancel(auditQueue, id, { db: fromDrizzle(tx, sql) });
    await settleAuditCredit(tx, id, false);
    return true;
  });
}

export async function claimAudit(id: string, attempt: number, db = getDatabase()) {
  const [audit] = await db.update(audits)
    .set({ status: "RUNNING", attempt, startedAt: sql`coalesce(${audits.startedAt}, now())`, updatedAt: new Date() })
    .where(and(
      eq(audits.id, id), sql`${audits.fixture} is not null`, inArray(audits.status, active),
      lt(audits.attempt, attempt),
    )).returning({ fixture: audits.fixture });
  return audit?.fixture;
}

function guardAttempt(id: string, attempt: number) {
  return and(eq(audits.id, id), eq(audits.status, "RUNNING"), eq(audits.attempt, attempt));
}

export async function isCurrentAttempt(id: string, attempt: number, db = getDatabase()) {
  const [current] = await db.select({ id: audits.id }).from(audits).where(guardAttempt(id, attempt));
  return Boolean(current);
}

export function markAuditFailed(id: string, attempt: number, errorCode: AuditErrorCode, db = getDatabase()) {
  return db.transaction(async (tx) => {
    const [failed] = await tx.update(audits).set({ status: "FAILED", errorCode, updatedAt: new Date(), finishedAt: new Date() })
      .where(guardAttempt(id, attempt)).returning({ id: audits.id });
    if (failed) await settleAuditCredit(tx, id, false);
  });
}

export function expireAbandonedAudits(db = getDatabase(), now = new Date()) {
  const cutoff = new Date(now.getTime() - 15 * 60_000);
  return db.transaction(async (tx) => {
    const expired = await tx.update(audits)
      .set({ status: "FAILED", errorCode: "TIMEOUT", updatedAt: now, finishedAt: now })
      .where(and(sql`${audits.fixture} is not null`, inArray(audits.status, active), lt(audits.updatedAt, cutoff)))
      .returning({ id: audits.id });
    for (const audit of expired) await settleAuditCredit(tx, audit.id, false);
  });
}

const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
export function decodeScreenshot(screenshot: AuditExecution["screenshots"][number]) {
  const { viewport, png } = screenshot;
  const bytes = Buffer.from(png, "base64");
  const { width, height } = viewports[viewport];
  if (
    bytes.length < 33 || bytes.length > maxScreenshotBytes ||
    !pngSignature.equals(bytes.subarray(0, 8)) || bytes.toString("ascii", 12, 16) !== "IHDR" ||
    bytes.readUInt32BE(16) !== width || bytes.readUInt32BE(20) !== height
  ) throw new Error("AUDIT_SCREENSHOT_INVALID");
  return bytes;
}

const technical = ["performance", "seo", "accessibility", "passive_security", "responsiveness"];
export async function finishAudit(id: string, attempt: number, fixture: Fixture, output: unknown, db = getDatabase()) {
  const { result, screenshots } = executionSchema.parse(output);
  if (result.execution?.fixture !== fixture || Buffer.byteLength(JSON.stringify(result)) > maxResultBytes) {
    throw new Error("AUDIT_OUTPUT_INVALID");
  }
  const evaluated = result.categories.filter((category) => category.status === "evaluated" && technical.includes(category.category));
  const status = evaluated.length === 0 ? "FAILED"
    : evaluated.length === technical.length && screenshots.length === 2 &&
      !evaluated.some((category) => category.status === "evaluated" &&
        category.category !== "performance" && category.metrics.some((metric) => metric.status === "unavailable")) ? "COMPLETED" : "PARTIAL";
  const images = screenshots.map((screenshot) => ({ auditId: id, viewport: screenshot.viewport, png: decodeScreenshot(screenshot) }));
  return db.transaction(async (tx) => {
    const [record] = await tx.update(audits).set({
      status,
      result,
      engineVersion: result.execution!.engine,
      errorCode: status === "FAILED" ? "CHECK_UNAVAILABLE" : null,
      finalUrl: fixtureFinalUrl(fixture),
      updatedAt: new Date(),
      finishedAt: new Date(),
    }).where(guardAttempt(id, attempt)).returning({ id: audits.id });
    if (!record) return undefined;
    if (images.length) await tx.insert(auditScreenshots).values(images);
    await settleAuditCredit(tx, id, status !== "FAILED");
    return status;
  });
}

export async function findOwnedScreenshot(ownerId: string, id: string, viewport: Viewport, db = getDatabase()) {
  if (!auditIdSchema.safeParse(id).success) return undefined;
  const [image] = await db.select({ png: auditScreenshots.png }).from(auditScreenshots)
    .innerJoin(audits, eq(auditScreenshots.auditId, audits.id))
    .where(and(eq(audits.id, id), eq(audits.ownerId, ownerId), eq(auditScreenshots.viewport, viewport)));
  return image?.png;
}
