import { auditIdSchema } from "@eiaudit/shared";
import { readDatabaseEnv } from "@eiaudit/shared/env";
import { and, desc, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";

export function connectDatabase(url: string, max = 5) {
  const client = postgres(url, { max });
  return { client, db: drizzle(client, { schema }) };
}

let connection: ReturnType<typeof connectDatabase> | undefined;
export function getDatabase() {
  connection ??= connectDatabase(readDatabaseEnv().DATABASE_URL);
  return connection.db;
}

const summary = {
  id: schema.audits.id,
  requestedUrl: schema.audits.requestedUrl,
  status: schema.audits.status,
  createdAt: schema.audits.createdAt,
} as const;

export function listOwnedAudits(
  ownerId: string,
  db = getDatabase(),
) {
  return db.select(summary).from(schema.audits).where(eq(schema.audits.ownerId, ownerId))
    .orderBy(desc(schema.audits.createdAt), desc(schema.audits.id)).limit(50);
}

export async function findOwnedAudit(ownerId: string, id: string, db = getDatabase()) {
  if (!auditIdSchema.safeParse(id).success) return undefined;
  const [audit] = await db.select(summary).from(schema.audits)
    .where(and(eq(schema.audits.id, id), eq(schema.audits.ownerId, ownerId))).limit(1);
  return audit;
}
