import { auditIdSchema } from "@eiaudit/shared";
import type { Viewport } from "@eiaudit/shared/controlled";
import { readDatabaseEnv } from "@eiaudit/shared/env";
import { and, desc, eq, sql } from "drizzle-orm";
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
  const [audit] = await db.select({ ...summary, startedAt: schema.audits.startedAt, finishedAt: schema.audits.finishedAt,
    finalUrl: schema.audits.finalUrl, errorCode: schema.audits.errorCode, result: schema.audits.result, fixture: schema.audits.fixture,
    screenshots: sql<Viewport[]>`array(
      select ${schema.auditScreenshots.viewport} from ${schema.auditScreenshots}
      where ${schema.auditScreenshots.auditId} = ${schema.audits.id}
      order by ${schema.auditScreenshots.viewport}
    )`,
  }).from(schema.audits)
    .where(and(eq(schema.audits.id, id), eq(schema.audits.ownerId, ownerId))).limit(1);
  return audit;
}
