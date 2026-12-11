import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import {
  auditQueue, cancelOwnedAudit, claimAudit, expireAbandonedAudits, findOwnedScreenshot,
  finishAudit, markAuditFailed, openAuditQueue, submitAudit,
} from "../../packages/database/audit-work";
import { findOwnedAudit } from "../../packages/database";
import { audits, user } from "../../packages/database/schema";
import type { AuditExecution } from "../../packages/shared/controlled";
import { startAuditWorker } from "../../apps/worker/consumer";
import { ExecutorError } from "../../packages/audit-engine/executor";
import { connectTestDatabase, migrateTestDatabase, testDatabaseUrl } from "../database";

const { client, db } = connectTestDatabase();
const owners = [randomUUID(), randomUUID()];
let queue: Awaited<ReturnType<typeof openAuditQueue>>;
const jobIds: string[] = [];
const partial: AuditExecution = { version: 1, result: {
  version: 1,
  execution: { engine: "controlled/1", fixture: "issues", durationMs: 32, phases: [], requests: 2, responseBytes: 900 },
  categories: [
    { category: "seo", status: "evaluated", findings: [], metrics: [] },
    { category: "performance", status: "unavailable", reason: "CHECK_UNAVAILABLE" },
  ],
}, screenshots: [] };

beforeAll(async () => {
  await migrateTestDatabase(db);
  queue = await openAuditQueue(testDatabaseUrl(), true);
  await db.insert(user).values(owners.map((id) => ({ id, name: "Teste de fila", email: `${id}@example.test` })));
}, 15_000);

afterAll(async () => {
  try {
    if (queue) {
      for (const id of jobIds) await queue.deleteJob(auditQueue, id);
      await queue.stop();
    }
    await db.delete(user).where(inArray(user.id, owners));
  } finally {
    await client.end();
  }
});

async function submit(owner: string, key = randomUUID()) {
  const response = await submitAudit(owner, "issues", key, queue, db);
  if (response.status !== "accepted") throw new Error(response.status);
  if (!jobIds.includes(response.id)) jobIds.push(response.id);
  return response.id;
}

it("commits one pg-boss job with the audit and serializes duplicates and active requests", async () => {
  const key = randomUUID();
  const [id, duplicate] = await Promise.all([submit(owners[0], key), submit(owners[0], key)]);
  expect(id).toBe(duplicate);
  expect(await submitAudit(owners[0], "baseline", randomUUID(), queue, db)).toEqual({ status: "active" });
  expect(await queue.getJobById(auditQueue, id)).toMatchObject({ id, data: { version: 1, auditId: id } });
  expect(await cancelOwnedAudit(owners[1], id, queue, db)).toBe(false);
  expect(await cancelOwnedAudit(owners[0], id, queue, db)).toBe(true);
  expect(await claimAudit(id, 1, db)).toBeUndefined();
});

it("rejects writes by older attempts and persists a partial result for the current attempt", async () => {
  const id = await submit(owners[0]);
  expect(await claimAudit(id, 1, db)).toBe("issues");
  expect(await claimAudit(id, 1, db)).toBeUndefined();
  expect(await claimAudit(id, 2, db)).toBe("issues");
  expect(await finishAudit(id, 1, "issues", partial, db)).toBeUndefined();
  expect(await finishAudit(id, 2, "issues", partial, db)).toBe("PARTIAL");
  expect(await findOwnedAudit(owners[0], id, db)).toMatchObject({ status: "PARTIAL", result: partial.result, screenshots: [] });
  expect(await findOwnedAudit(owners[1], id, db)).toBeUndefined();
  expect(await findOwnedScreenshot(owners[1], id, "desktop", db)).toBeUndefined();
});

it("keeps cancellation terminal and reconciles abandoned controlled work", async () => {
  const cancelled = await submit(owners[1]);
  expect(await claimAudit(cancelled, 1, db)).toBe("issues");
  expect(await cancelOwnedAudit(owners[1], cancelled, queue, db)).toBe(true);
  await markAuditFailed(cancelled, 1, "TIMEOUT", db);
  expect(await findOwnedAudit(owners[1], cancelled, db)).toMatchObject({ status: "CANCELLED" });

  const abandoned = await submit(owners[1]);
  await db.update(audits).set({ updatedAt: new Date(Date.now() - 16 * 60_000) }).where(eq(audits.id, abandoned));
  await expireAbandonedAudits(db);
  expect(await findOwnedAudit(owners[1], abandoned, db)).toMatchObject({ status: "FAILED", errorCode: "TIMEOUT" });
});

it("rolls back an audit when the queue write fails", async () => {
  const key = randomUUID();
  const send = vi.spyOn(queue, "send").mockRejectedValueOnce(new Error("test queue failure"));
  try {
    await expect(submitAudit(owners[0], "issues", key, queue, db)).rejects.toThrow("test queue failure");
  } finally {
    send.mockRestore();
  }
  expect(await db.select({ id: audits.id }).from(audits).where(eq(audits.idempotencyKey, key))).toEqual([]);
});

it("runs the worker again after one transient pg-boss failure", async () => {
  const id = await submit(owners[0]);
  const shutdown = new AbortController();
  const run = vi.fn()
    .mockRejectedValueOnce(new ExecutorError("EXECUTOR_UNAVAILABLE"))
    .mockResolvedValueOnce(partial);
  const worker = await startAuditWorker(queue, db, shutdown.signal, run);
  try {
    await expect.poll(async () => (await findOwnedAudit(owners[0], id, db))?.status, {
      timeout: 17_000, interval: 300,
    }).toBe("PARTIAL");
    expect(run).toHaveBeenCalledTimes(2);
    expect(await queue.getJobById(auditQueue, id)).toMatchObject({ retryCount: 1 });
  } finally {
    shutdown.abort();
    await queue.offWork(auditQueue, { id: worker });
  }
}, 20_000);
