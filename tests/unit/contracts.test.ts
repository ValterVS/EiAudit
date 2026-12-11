import { describe, expect, it } from "vitest";
import {
  auditJobSchema, auditRequestSchema, auditResultSchema, auditStatusSchema,
  auditStatuses, findingSchema, metricSchema,
} from "../../packages/shared/audit";
import { readAuthEnv, readDatabaseEnv } from "../../packages/shared/env";
import { signUpSchema } from "../../packages/shared/auth-input";

const source = { tool: "internal-test", version: "1" };
const finding = {
  id: "finding-1", category: "seo", title: "Título", description: "Descrição",
  severity: "medium", priority: "high", source, recommendation: "Revisar estrutura",
};

describe("audit contracts", () => {
  it("versions requests, jobs and processing states", () => {
    expect(auditStatuses.every((state) => auditStatusSchema.safeParse(state).success)).toBe(true);
    expect(auditStatusSchema.safeParse("PENDING").success).toBe(false);
    expect(auditRequestSchema.safeParse({ version: 2, url: "https://example.org" }).success).toBe(false);
    expect(auditRequestSchema.safeParse({ version: 1, url: "ftp://example.org" }).success).toBe(false);
    expect(auditJobSchema.safeParse({ version: 1, auditId: "invalid" }).success).toBe(false);
  });

  it("requires evidence for objective findings", () => {
    expect(findingSchema.safeParse({ ...finding, kind: "objective", evidence: [] }).success).toBe(false);
    expect(findingSchema.safeParse({ ...finding, kind: "objective", evidence: [{ source, summary: "Evidence" }] }).success).toBe(true);
    expect(findingSchema.safeParse({ ...finding, kind: "subjective" }).success).toBe(true);
  });

  it("distinguishes missing checks from measurements and separates field and lab data", () => {
    const unavailable = { status: "unavailable", name: "LCP", reason: "Sem dados de campo" };
    expect(metricSchema.safeParse(unavailable).success).toBe(true);
    expect(metricSchema.safeParse({ ...unavailable, value: 0 }).success).toBe(false);
    const measured = { status: "measured", name: "LCP", value: 1200, unit: "ms", source };
    expect(metricSchema.safeParse(measured).success).toBe(false);
    expect(metricSchema.safeParse({ ...measured, context: "lab" }).success).toBe(true);
    expect(metricSchema.safeParse({ ...measured, context: "field" }).success).toBe(true);
  });

  it("rejects duplicate categories, mismatched findings and scores without methodology", () => {
    const absent = { status: "not_run", category: "seo", reason: "ENGINE_UNAVAILABLE" };
    const evaluated = { status: "evaluated", category: "performance", metrics: [], findings: [] };
    expect(auditResultSchema.safeParse({ version: 1, categories: [absent] }).success).toBe(true);
    expect(auditResultSchema.safeParse({ version: 1, categories: [absent, absent] }).success).toBe(false);
    expect(auditResultSchema.safeParse({ version: 1, categories: [{ ...evaluated, score: { value: 0 } }] }).success).toBe(false);
    expect(auditResultSchema.safeParse({
      version: 1, categories: [{ ...evaluated, findings: [{ ...finding, kind: "subjective" }] }],
    }).success).toBe(false);
  });
});

describe("configuration and account input", () => {
  it("validates local and HTTPS origins and redacts invalid settings", () => {
    const database = "postgresql://local@127.0.0.1/eiaudit";
    const env = {
      DATABASE_URL: database,
      BETTER_AUTH_URL: "http://localhost:3000/",
      BETTER_AUTH_SECRET: "fixture-secret-for-testing-only-abcd1234",
    };
    expect(readAuthEnv(env).BETTER_AUTH_URL).toBe("http://localhost:3000");
    expect(readAuthEnv({ ...env, BETTER_AUTH_URL: "https://example.org" }).DATABASE_URL).toBe(database);
    expect(() => readDatabaseEnv({ DATABASE_URL: "invalid-sensitive-value" })).toThrow(/^Configuração inválida ou ausente: DATABASE_URL\.$/);
    expect(() => readAuthEnv({ ...env, BETTER_AUTH_URL: "http://example.org" })).toThrow(/HTTPS/);
    expect(() => readAuthEnv({ ...env, BETTER_AUTH_URL: "https://example.org/path" })).toThrow(/BETTER_AUTH_URL/);
    expect(() => readAuthEnv({ ...env, BETTER_AUTH_SECRET: "x".repeat(50) })).toThrow(/BETTER_AUTH_SECRET/);
  });

  it("validates name, email and password length", () => {
    const input = { name: "  Ana Silva  ", email: "ana@example.org", password: "fixture-only-password" };
    expect(signUpSchema.parse(input).name).toBe("Ana Silva");
    expect(signUpSchema.safeParse({ ...input, email: "ana" }).success).toBe(false);
    expect(signUpSchema.safeParse({ ...input, password: "short" }).success).toBe(false);
    expect(signUpSchema.safeParse({ ...input, name: " " }).success).toBe(false);
  });
});
