import { auditStatuses, type AuditErrorCode, type AuditResult } from "@eiaudit/shared";
import type { Fixture, Viewport } from "@eiaudit/shared/controlled";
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
  check("audits_controlled_fixture", sql`${table.fixture} in ('baseline', 'issues', 'dynamic')`),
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
