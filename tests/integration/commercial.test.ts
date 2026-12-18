import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, expect, it } from "vitest";
import { cancelOwnedAudit, claimAudit, finishAudit, openAuditQueue, submitAudit } from "../../packages/database/audit-work";
import { creditBalance, creditHistory, grantCredits } from "../../packages/database/credits";
import { deleteOwnedAudit, purgeExpiredAudits } from "../../packages/database/retention";
import { auditScreenshots, audits, creditMovements, reportDiagnoses, user } from "../../packages/database/schema";
import { connectTestDatabase, migrateTestDatabase, testDatabaseUrl } from "../database";

const connection = connectTestDatabase();
const { db } = connection;
const owners = [randomUUID(), randomUUID()];
let queue: Awaited<ReturnType<typeof openAuditQueue>>;

beforeAll(async () => {
  await migrateTestDatabase(db);
  await db.insert(user).values(owners.map((id) => ({ id, name: "Pessoa de teste", email: `${id}@example.test` })));
  queue = await openAuditQueue(testDatabaseUrl(), true);
}, 10_000);
afterAll(async () => {
  await queue?.stop();
  await db.delete(creditMovements).where(inArray(creditMovements.ownerId, owners));
  await db.delete(user).where(inArray(user.id, owners));
  await connection.client.end();
});

it("reserves credits atomically, preserves idempotency and settles only on terminal audit state", async () => {
  const [owner, outsider] = owners;
  const grant = randomUUID();
  expect(await grantCredits(owner, 2, grant, db)).toBe(true);
  expect(await grantCredits(owner, 2, grant, db)).toBe(true);
  expect(await grantCredits(owner, 4, grant, db)).toBe(false);
  expect(await creditBalance(owner, db)).toBe(2);
  const requested = randomUUID();
  const ask = (key: string) => submitAudit(owner, "https_dynamic", key, queue, db, 2);
  const [first, duplicate] = await Promise.all([ask(requested), ask(requested)]);
  expect(first).toEqual(duplicate);
  if (first.status !== "accepted") throw new Error("Expected reservation");
  expect(await ask(randomUUID())).toEqual({ status: "active" });
  expect(await creditBalance(owner, db)).toBe(0);
  expect(await cancelOwnedAudit(outsider, first.id, queue, db)).toBe(false);
  expect(await cancelOwnedAudit(owner, first.id, queue, db)).toBe(true);
  expect(await cancelOwnedAudit(owner, first.id, queue, db)).toBe(false);
  expect(await creditBalance(owner, db)).toBe(2);

  const second = await ask(randomUUID());
  if (second.status !== "accepted") throw new Error("Expected reservation");
  await claimAudit(second.id, 1, db);
  await claimAudit(second.id, 2, db);
  const partial = { version: 1, screenshots: [], result: { version: 1,
    categories: [{ category: "seo", status: "evaluated", findings: [], metrics: [] }],
    execution: { engine: "fixture", fixture: "https_dynamic", durationMs: 1, phases: [], requests: 1, responseBytes: 5 },
  } };
  expect(await finishAudit(second.id, 1, "https_dynamic", partial, db)).toBeUndefined();
  expect(await finishAudit(second.id, 2, "https_dynamic", partial, db)).toBe("PARTIAL");
  expect(await ask(randomUUID())).toEqual({ status: "credits" });
  expect(await creditBalance(outsider, db)).toBe(0);
  expect((await creditHistory(owner, db)).map(({ kind, delta }) => [kind, delta])).toEqual(
    expect.arrayContaining([["grant", 2], ["reserve", -2], ["refund", 2], ["consume", 0]]),
  );
});

it("deletes only the owner's terminal reports, with cascading evidence and independent spending records", async () => {
  const [owner, outsider] = owners;
  const [report] = await db.insert(audits).values({ ownerId: owner, status: "COMPLETED", requestedUrl: "https://fixture.example.org" })
    .returning();
  await db.insert(auditScreenshots).values({ auditId: report.id, viewport: "desktop", png: Buffer.alloc(64) });
  await db.insert(reportDiagnoses).values({
    auditId: report.id, requestKey: randomUUID(), version: 1, prompt: "test", mode: "simulated",
    provider: "simulation", model: "test", status: "RUNNING", profile: "test",
  });
  expect(await deleteOwnedAudit(owner, report.id, db)).toBe(false);
  await db.update(reportDiagnoses).set({ status: "FAILED" }).where(eq(reportDiagnoses.auditId, report.id));
  expect(await deleteOwnedAudit(outsider, report.id, db)).toBe(false);
  expect(await deleteOwnedAudit(owner, report.id, db)).toBe(true);
  expect(await db.select().from(auditScreenshots).where(eq(auditScreenshots.auditId, report.id))).toEqual([]);
  expect(await db.select().from(reportDiagnoses).where(eq(reportDiagnoses.auditId, report.id))).toEqual([]);
  const [old] = await db.insert(audits).values({
    ownerId: owner, status: "FAILED", requestedUrl: "https://fixture.example.org", createdAt: new Date("2024-01-01"),
  }).returning();
  expect(await purgeExpiredAudits(90, db)).toBeGreaterThanOrEqual(1);
  expect(await db.select().from(audits).where(eq(audits.id, old.id))).toEqual([]);
});
