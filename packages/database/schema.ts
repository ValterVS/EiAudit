import { auditStatuses, type AuditErrorCode, type AuditResult } from "@eiaudit/shared";
import type { Fixture, Viewport } from "@eiaudit/shared/controlled";
import { diagnosisStatuses, type Diagnosis, type DiagnosisError, type ProviderUsage } from "@eiaudit/shared/diagnosis";
import { sql } from "drizzle-orm";
import { bigint, boolean, check, customType, index, integer, jsonb, pgEnum, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";

const instant = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });

export const user = pgTable("user", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified").default(false).notNull(),
  image: text("image"),
  createdAt: instant("created_at").defaultNow().notNull(),
  updatedAt: instant("updated_at").defaultNow().notNull(),
});

export const session = pgTable("session", {
  id: text("id").primaryKey(),
  expiresAt: instant("expires_at").notNull(),
  token: text("token").notNull().unique(),
  createdAt: instant("created_at").defaultNow().notNull(),
  updatedAt: instant("updated_at").defaultNow().notNull(),
  ipAddress: text("ip_address"),
  userAgent: text("user_agent"),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
}, (table) => [index("session_user_idx").on(table.userId)]);

export const account = pgTable("account", {
  id: text("id").primaryKey(),
  accountId: text("account_id").notNull(),
  providerId: text("provider_id").notNull(),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  accessToken: text("access_token"),
  refreshToken: text("refresh_token"),
  idToken: text("id_token"),
  accessTokenExpiresAt: instant("access_token_expires_at"),
  refreshTokenExpiresAt: instant("refresh_token_expires_at"),
  scope: text("scope"),
  password: text("password"),
  createdAt: instant("created_at").defaultNow().notNull(),
  updatedAt: instant("updated_at").defaultNow().notNull(),
}, (table) => [
  index("account_user_idx").on(table.userId),
  uniqueIndex("account_provider_idx").on(table.providerId, table.accountId),
]);

export const verification = pgTable("verification", {
  id: text("id").primaryKey(),
  identifier: text("identifier").notNull(),
  value: text("value").notNull(),
  expiresAt: instant("expires_at").notNull(),
  createdAt: instant("created_at").defaultNow().notNull(),
  updatedAt: instant("updated_at").defaultNow().notNull(),
}, (table) => [index("verification_identifier_idx").on(table.identifier)]);

export const rateLimit = pgTable("rate_limit", {
  id: text("id").primaryKey(),
  key: text("key").notNull().unique(),
  count: integer("count").notNull(),
  lastRequest: bigint("last_request", { mode: "number" }).notNull(),
});

export const auditStatus = pgEnum("audit_status", auditStatuses);
export const audits = pgTable("audits", {
  id: uuid("id").defaultRandom().primaryKey(),
  ownerId: text("owner_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  idempotencyKey: uuid("idempotency_key"),
  fixture: text("fixture").$type<Fixture>(),
  attempt: integer("attempt").default(0).notNull(),
  requestedUrl: text("requested_url").notNull(),
  finalUrl: text("final_url"),
  status: auditStatus("status").default("QUEUED").notNull(),
  engineVersion: text("engine_version"),
  resultVersion: integer("result_version").default(1).notNull(),
  result: jsonb("result").$type<AuditResult>(),
  errorCode: text("error_code").$type<AuditErrorCode>(),
  createdAt: instant("created_at").defaultNow().notNull(),
  updatedAt: instant("updated_at").defaultNow().notNull(),
  startedAt: instant("started_at"),
  finishedAt: instant("finished_at"),
}, (table) => [
  index("audits_owner_history_idx").on(table.ownerId, table.createdAt.desc(), table.id.desc()),
  uniqueIndex("audits_owner_idempotency_idx").on(table.ownerId, table.idempotencyKey),
  uniqueIndex("audits_owner_active_idx").on(table.ownerId)
    .where(sql`${table.fixture} is not null and ${table.status} in ('QUEUED', 'RUNNING')`),
  check("audits_controlled_fixture", sql`${table.fixture} in ('baseline', 'issues', 'dynamic', 'https_dynamic')`),
  check("audits_result_version_positive", sql`${table.resultVersion} > 0`),
  check("audits_requested_url_length", sql`length(${table.requestedUrl}) between 1 and 2048`),
  check("audits_final_url_length", sql`length(${table.finalUrl}) between 1 and 2048`),
]);

const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => "bytea" });
export const auditScreenshots = pgTable("audit_screenshots", {
  auditId: uuid("audit_id").notNull().references(() => audits.id, { onDelete: "cascade" }),
  viewport: text("viewport").$type<Viewport>().notNull(),
  png: bytea("png").notNull(),
}, (table) => [
  primaryKey({ columns: [table.auditId, table.viewport] }),
  check("audit_screenshot_viewport", sql`${table.viewport} in ('desktop', 'mobile')`),
  check("audit_screenshot_bytes", sql`octet_length(${table.png}) between 24 and 393216`),
]);

export const reportStatus = pgEnum("diagnosis_status", diagnosisStatuses);
export const reportDiagnoses = pgTable("report_diagnoses", {
  id: uuid("id").defaultRandom().primaryKey(),
  auditId: uuid("audit_id").notNull().references(() => audits.id, { onDelete: "cascade" }),
  requestKey: uuid("request_key").notNull(),
  profile: text("profile").notNull(),
  mode: text("mode").$type<"simulated" | "live">().notNull(),
  status: reportStatus("status").notNull().default("QUEUED"),
  provider: text("provider").notNull(),
  model: text("model").notNull(),
  version: integer("version").notNull(),
  prompt: text("prompt").notNull(),
  result: jsonb("result").$type<Diagnosis>(),
  evidenceLabels: jsonb("evidence_labels").$type<Record<string, string>>(),
  error: text("error").$type<DiagnosisError>(),
  attempts: integer("attempts").notNull().default(0),
  durationMs: integer("duration_ms"),
  createdAt: instant("created_at").notNull().defaultNow(),
  startedAt: instant("started_at"),
  finishedAt: instant("finished_at"),
}, (table) => [
  uniqueIndex("diagnosis_idempotency").on(table.auditId, table.requestKey),
  uniqueIndex("diagnosis_one_active").on(table.auditId).where(sql`${table.status} in ('QUEUED', 'RUNNING')`),
  index("diagnosis_latest").on(table.auditId, table.createdAt.desc()),
]);

export const reportSpending = pgTable("report_spending", {
  reportId: uuid("report_id").notNull(),
  // Keep metering through report deletion. This identifier relates to the budget, without page data.
  ownerId: text("owner_id").notNull(),
  attempt: integer("attempt").notNull(),
  reservedNanos: bigint("reserved_nanos", { mode: "bigint" }).notNull(),
  countingMismatch: boolean("counting_mismatch").default(false).notNull(),
  actualNanos: bigint("actual_nanos", { mode: "bigint" }),
  usage: jsonb("usage").$type<ProviderUsage>(),
  createdAt: instant("created_at").notNull().defaultNow(),
  accountedAt: instant("accounted_at"),
}, (table) => [
  primaryKey({ columns: [table.reportId, table.attempt] }),
  index("report_spending_owner_day").on(table.ownerId, table.createdAt),
]);

export const creditKind = pgEnum("credit_kind", ["grant", "reserve", "consume", "refund"]);
export const creditMovements = pgTable("credit_movements", {
  id: uuid("id").defaultRandom().primaryKey(),
  ownerId: text("owner_id").notNull(),
  auditId: uuid("audit_id"),
  requestKey: uuid("request_key"),
  kind: creditKind("kind").notNull(),
  delta: integer("delta").notNull(),
  createdAt: instant("created_at").notNull().defaultNow(),
}, (table) => [
  index("credit_owner_history").on(table.ownerId, table.createdAt),
  uniqueIndex("credit_reserve_identity").on(table.auditId).where(sql`${table.kind} = 'reserve'`),
  uniqueIndex("credit_settlement_identity").on(table.auditId).where(sql`${table.kind} in ('consume', 'refund')`),
  uniqueIndex("credit_request_identity").on(table.ownerId, table.kind, table.requestKey),
  check("credit_movement_valid", sql`
    (${table.kind} = 'grant' and ${table.delta} between 1 and 10000 and ${table.auditId} is null and ${table.requestKey} is not null) or
    (${table.kind} = 'reserve' and ${table.delta} between -100 and 0 and ${table.auditId} is not null) or
    (${table.kind} = 'consume' and ${table.delta} = 0 and ${table.auditId} is not null and ${table.requestKey} is null) or
    (${table.kind} = 'refund' and ${table.delta} between 0 and 100 and ${table.auditId} is not null and ${table.requestKey} is null)
  `),
]);
