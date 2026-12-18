import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { startReportWorker } from "../../apps/worker/report-consumer";
import { simulatedProvider, type DiagnosisProvider } from "../../packages/ai/provider";
import { findOwnedAudit } from "../../packages/database";
import { openAuditQueue } from "../../packages/database/audit-work";
import { claimDiagnosis, expireDiagnoses, latestDiagnosis, reconcileDiagnosis, reserveDiagnosis, settleDiagnosis, submitDiagnosis } from "../../packages/database/diagnosis";
import { audits, reportDiagnoses, reportSpending, user } from "../../packages/database/schema";
import { controlledFixtures } from "../../packages/shared/controlled";
import { reportQueue } from "../../packages/shared/diagnosis";
import { diagnosisConfig, type LiveConfig } from "../../packages/shared/diagnosis-config";
import { connectTestDatabase, migrateTestDatabase, testDatabaseUrl } from "../database";

const { client, db } = connectTestDatabase();
const ownerIds = Array.from({ length: 3 }, () => randomUUID());
const reportIds: string[] = [];
let queue: Awaited<ReturnType<typeof openAuditQueue>>;

const policy = diagnosisConfig({
  EIAUDIT_AI_MODE: "live", EIAUDIT_AI_LIVE_AUTHORIZED: "1", EIAUDIT_AI_MODEL: "fixture-model",
  EIAUDIT_AI_APPROVED_MODEL: "fixture-model", EIAUDIT_AI_INPUT_NANOS: "10", EIAUDIT_AI_OUTPUT_NANOS: "20",
  EIAUDIT_AI_INPUT_BOUND: "2000", EIAUDIT_AI_OUTPUT_LIMIT: "500", EIAUDIT_AI_ANALYSIS_NANOS: "60000",
  EIAUDIT_AI_DAILY_NANOS: "60000", EIAUDIT_AI_GLOBAL_NANOS: "60000",
}, { model: "fixture-model", inputNanos: 10n, outputNanos: 20n, maximumInput: 2000 });
if (policy.mode !== "live") throw new Error("Expected test policy");
const live: LiveConfig = policy;

beforeAll(async () => {
  await migrateTestDatabase(db);
  await db.insert(user).values(ownerIds.map((id) => ({ id, name: "Teste de relatórios", email: `${id}@example.test` })));
  queue = await openAuditQueue(testDatabaseUrl(), true, reportQueue);
}, 15_000);

afterAll(async () => {
  try {
    if (queue) {
      for (const id of reportIds) await queue.deleteJob(reportQueue, id);
      await queue.stop();
    }
    if (reportIds.length) await db.delete(reportSpending).where(inArray(reportSpending.reportId, reportIds));
    await db.delete(user).where(inArray(user.id, ownerIds));
  } finally {
    await client.end();
  }
});

async function technical(ownerId: string) {
  const [audit] = await db.insert(audits).values({
    ownerId, requestedUrl: controlledFixtures.dynamic, fixture: "dynamic", status: "COMPLETED",
    result: { version: 1, categories: [] },
  }).returning({ id: audits.id });
  return audit.id;
}

async function start(ownerId: string, auditId?: string, key = randomUUID()) {
  const audit = auditId ?? await technical(ownerId);
  const id = await submitDiagnosis(ownerId, audit, key, live, queue, db);
  if (!id) throw new Error("Missing report");
  if (!reportIds.includes(id)) reportIds.push(id);
  return { id, audit };
}

test("atomically authorizes and enqueues once, rolls back failure and safely closes stale work", async () => {
  const [owner, other] = ownerIds;
  const audit = await technical(owner);
  expect(await submitDiagnosis(other, audit, randomUUID(), live, queue, db)).toBeUndefined();
  const send = vi.spyOn(queue, "send").mockRejectedValueOnce(new Error("Queue failed"));
  try {
    await expect(start(owner, audit)).rejects.toThrow("Queue failed");
    expect(await latestDiagnosis(owner, audit, db)).toBeUndefined();
  } finally {
    send.mockRestore();
  }
  const key = randomUUID();
  const [first, duplicate, sameProfileActive] = await Promise.all([start(owner, audit, key), start(owner, audit, key), start(owner, audit)]);
  expect([duplicate.id, sameProfileActive.id]).toEqual([first.id, first.id]);
  expect(await queue.getJobById(reportQueue, first.id)).toMatchObject({ data: { reportId: first.id, version: 1 } });
  expect(await latestDiagnosis(other, audit, db)).toBeUndefined();
  expect(await claimDiagnosis(first.id, db)).toMatchObject({ status: "RUNNING", ownerId: owner });
  expect(await claimDiagnosis(first.id, db)).toBeUndefined();
  await db.update(reportDiagnoses).set({ startedAt: new Date(Date.now() - 16 * 60_000) }).where(eq(reportDiagnoses.id, first.id));
  await expireDiagnoses(db);
  await settleDiagnosis(first.id, { status: "COMPLETED", attempts: 1, durationMs: 500 }, db);
  expect(await latestDiagnosis(owner, audit, db)).toMatchObject({ status: "UNAVAILABLE", error: "INTERRUPTED" });
  expect(await findOwnedAudit(owner, audit, db)).toMatchObject({ status: "COMPLETED", result: { version: 1 } });
});

test("retries a transient worker failure only after reserving the next attempt", async () => {
  const owner = ownerIds[0];
  const { id, audit } = await start(owner);
  await db.update(audits).set({ result: { version: 1, categories: [{
    category: "performance", status: "evaluated", findings: [],
    metrics: [{ status: "measured", name: "LCP", value: 1500, unit: "ms", source: { tool: "test" }, context: "lab" }],
  }] } }).where(eq(audits.id, audit));
  const shutdown = new AbortController();
  const usage = { input: 300, output: 80, reasoning: 20 };
  const provider = vi.fn<DiagnosisProvider>()
    .mockResolvedValueOnce({ outcome: "error", code: "TIMEOUT", retry: true })
    .mockImplementationOnce(async (evidence, signal) => ({ ...await simulatedProvider(evidence, signal), usage }));
  const worker = await startReportWorker(queue, db, live, provider, shutdown.signal);
  try {
    await expect.poll(async () => (await latestDiagnosis(owner, audit, db))?.status, { timeout: 9000 }).toBe("COMPLETED");
    expect(provider).toHaveBeenCalledTimes(2);
    expect(await latestDiagnosis(owner, audit, db)).toMatchObject({ attempts: 2, mode: "live" });
    const ledger = await db.select().from(reportSpending).where(eq(reportSpending.reportId, id));
    expect(ledger).toEqual(expect.arrayContaining([
      expect.objectContaining({ attempt: 1, actualNanos: null, reservedNanos: 30_000n }),
      expect.objectContaining({ attempt: 2, usage, actualNanos: 4_600n }),
    ]));
  } finally {
    shutdown.abort();
    await queue.offWork(reportQueue, { id: worker });
    await db.delete(reportSpending).where(eq(reportSpending.reportId, id));
  }
});

test("serializes reservations, applies account and instance limits and retains unknown billing", async () => {
  const [owner, other, third] = ownerIds;
  const [first, same, different, outside] = await Promise.all([start(owner), start(owner), start(other), start(third)]);
  const items = [first.id, same.id, different.id, outside.id];
  await Promise.all(items.map((id) => claimDiagnosis(id, db)));
  const daily = { ...live, dailyNanos: live.reservation };
  expect(await reserveDiagnosis({ ...daily, profile: "changed" }, first.id, owner, 1, db)).toBe(false);
  const bids = await Promise.all([
    reserveDiagnosis(daily, first.id, owner, 1, db), reserveDiagnosis(daily, same.id, owner, 1, db),
  ]);
  expect(bids.filter(Boolean)).toHaveLength(1);
  const accepted = bids[0] ? first.id : same.id;
  expect(await reserveDiagnosis(live, different.id, owner, 1, db)).toBe(false);
  expect(await reserveDiagnosis(live, accepted, owner, 1, db)).toBe(false);
  expect(await reconcileDiagnosis(live, accepted, 1, undefined, db)).toBe(true);

  const others = await Promise.all([
    reserveDiagnosis(live, different.id, other, 1, db), reserveDiagnosis(live, outside.id, third, 1, db),
  ]);
  expect(others.filter(Boolean)).toHaveLength(1);
  const second = others[0] ? different.id : outside.id;
  const secondOwner = others[0] ? other : third;
  expect(await reserveDiagnosis(live, second, secondOwner, 2, db)).toBe(false);

  const usage = { input: 400, output: 100, reasoning: 70 };
  await reconcileDiagnosis(live, second, 1, usage, db);
  await reconcileDiagnosis(live, second, 1, { input: 0, output: 0, reasoning: 0 }, db);
  expect(await reserveDiagnosis(live, second, secondOwner, 2, db)).toBe(false);
  expect(await reserveDiagnosis({ ...live, globalNanos: 100_000n, analysisNanos: live.reservation }, second, secondOwner, 2, db)).toBe(false);
  expect(await reserveDiagnosis({ ...live, globalNanos: 100_000n }, second, secondOwner, 2, db)).toBe(true);
  expect(await reconcileDiagnosis(live, second, 2, { input: 10_000, output: 500, reasoning: 0 }, db)).toBe(false);
  expect(await reserveDiagnosis({ ...live, globalNanos: 1_000_000n }, accepted, owner, 2, db)).toBe(false);
  const ledger = await db.select().from(reportSpending).where(inArray(reportSpending.reportId, items));
  expect(ledger).toEqual(expect.arrayContaining([
    expect.objectContaining({ reportId: accepted, reservedNanos: 30_000n, actualNanos: null }),
    expect.objectContaining({ reportId: second, attempt: 1, actualNanos: 6_000n, usage }),
  ]));
});
