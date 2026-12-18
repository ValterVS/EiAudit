import { and, desc, eq, sql } from "drizzle-orm";
import { auditIdSchema } from "@eiaudit/shared";
import { getDatabase } from "./index.ts";
import { creditMovements, user } from "./schema.ts";

type Database = ReturnType<typeof getDatabase>;
type CreditTransaction = Pick<Database, "insert" | "select">;

export function readAuditCreditCost(value = process.env.EIAUDIT_CREDIT_COST) {
  const beta = process.env.EIAUDIT_PRIVATE_BETA === "1";
  if (value === undefined) return beta ? undefined : 0;
  if (beta && value === "0") return undefined;
  return /^(?:0|[1-9][0-9]?|100)$/.test(value) ? Number(value) : undefined;
}

export async function creditBalance(ownerId: string, db: Pick<Database, "select"> = getDatabase()) {
  const [row] = await db.select({ balance: sql<string>`coalesce(sum(${creditMovements.delta}), 0)::text` })
    .from(creditMovements).where(eq(creditMovements.ownerId, ownerId));
  return Number(row.balance);
}

export function creditHistory(ownerId: string, db = getDatabase()) {
  return db.select({ id: creditMovements.id, kind: creditMovements.kind, createdAt: creditMovements.createdAt,
    delta: creditMovements.delta })
    .from(creditMovements).where(eq(creditMovements.ownerId, ownerId))
    .orderBy(desc(creditMovements.createdAt), desc(creditMovements.id)).limit(30);
}

// The caller holds the owner lock through creation of the audit and queue job.
export async function recordAuditReservation(tx: CreditTransaction, record: {
  ownerId: string; auditId: string; requestKey: string; cost: number;
}) {
  const { cost, ...identity } = record;
  await tx.insert(creditMovements).values({ ...identity, kind: "reserve", delta: -cost });
}

// Terminal state and settlement share the same transaction and guarded audit row.
export async function settleAuditCredit(tx: CreditTransaction, auditId: string, delivered: boolean) {
  const [reservation] = await tx.select({ ownerId: creditMovements.ownerId, delta: creditMovements.delta })
    .from(creditMovements).where(and(eq(creditMovements.auditId, auditId), eq(creditMovements.kind, "reserve")));
  if (!reservation) return;
  await tx.insert(creditMovements).values({
    ownerId: reservation.ownerId, auditId, kind: delivered ? "consume" : "refund",
    delta: delivered ? 0 : -reservation.delta,
  }).onConflictDoNothing();
}

export async function grantCredits(ownerId: string, quantity: number, requestKey: string, db = getDatabase()) {
  if (!auditIdSchema.safeParse(requestKey).success || !Number.isInteger(quantity) || quantity < 1 || quantity > 10000) return false;
  return db.transaction(async (tx) => {
    const [owner] = await tx.select({ id: user.id }).from(user).where(eq(user.id, ownerId)).for("update");
    if (!owner) return false;
    const [previous] = await tx.select({ delta: creditMovements.delta }).from(creditMovements)
      .where(and(eq(creditMovements.ownerId, ownerId), eq(creditMovements.kind, "grant"), eq(creditMovements.requestKey, requestKey)));
    if (previous) return previous.delta === quantity;
    const [inserted] = await tx.insert(creditMovements).values({
      ownerId, kind: "grant", requestKey, delta: quantity,
    }).onConflictDoNothing().returning({ id: creditMovements.id });
    return Boolean(inserted);
  });
}
