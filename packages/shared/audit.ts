import { z } from "zod";

export const auditCategories = [
  "performance", "seo", "accessibility", "passive_security",
  "responsiveness", "ui_ux", "conversion",
] as const;
export const auditStatuses = ["QUEUED", "RUNNING", "COMPLETED", "PARTIAL", "FAILED", "CANCELLED"] as const;

export const auditCategorySchema = z.enum(auditCategories);
export const auditStatusSchema = z.enum(auditStatuses);
export const auditIdSchema = z.uuid();
export const auditRequestSchema = z.object({
  version: z.literal(1),
  url: z.url({ protocol: /^https?$/ }).max(2048),
});
export const auditJobSchema = z.object({ version: z.literal(1), auditId: auditIdSchema });

const source = z.object({
  tool: z.string().min(1),
  version: z.string().min(1).optional(),
});
const absentCheck = z.enum(["unavailable", "not_run"]);
export const evidenceSchema = z.object({
  source,
  summary: z.string().min(1),
  resource: z.string().optional(),
  element: z.string().optional(),
});
const finding = z.object({
  id: z.string().min(1),
  category: auditCategorySchema,
  title: z.string().min(1),
  description: z.string().min(1),
  severity: z.enum(["info", "low", "medium", "high", "critical"]),
  priority: z.enum(["low", "medium", "high"]),
  source,
  affectedResource: z.string().optional(),
  recommendation: z.string().min(1),
});
export const findingSchema = z.discriminatedUnion("kind", [
  finding.extend({ kind: z.literal("objective"), evidence: z.array(evidenceSchema).min(1) }),
  finding.extend({ kind: z.literal("subjective"), evidence: z.array(evidenceSchema).optional() }),
]);
export const metricSchema = z.discriminatedUnion("status", [
  z.object({
    status: z.literal("measured"),
    name: z.string().min(1),
    value: z.number(),
    unit: z.string().min(1),
    context: z.enum(["lab", "field"]),
    source,
  }).strict(),
  z.object({ status: absentCheck, name: z.string().min(1), reason: z.string().min(1) }).strict(),
]);
export const auditErrorCodeSchema = z.enum([
  "ENGINE_UNAVAILABLE", "TARGET_UNAVAILABLE", "TIMEOUT", "POLICY_BLOCKED", "INTERNAL_ERROR",
  "CHECK_UNAVAILABLE", "ANALYSIS_PENDING", "SANDBOX_UNAVAILABLE", "EXECUTOR_UNAVAILABLE",
  "RESOURCE_LIMITS_UNAVAILABLE",
]);
export const categoryResultSchema = z.discriminatedUnion("status", [
  z.object({
    status: z.literal("evaluated"),
    category: auditCategorySchema,
    findings: z.array(findingSchema),
    metrics: z.array(metricSchema),
    score: z.object({ value: z.number().min(0).max(100), methodology: z.string().min(1) }).optional(),
  }).strict(),
  z.object({
    status: absentCheck,
    category: auditCategorySchema,
    reason: auditErrorCodeSchema,
  }).strict(),
]);

export const auditResultSchema = z.object({
  version: z.literal(1),
  categories: z.array(categoryResultSchema).max(auditCategories.length),
  execution: z.object({
    engine: z.string().max(40),
    durationMs: z.number().int().nonnegative(),
    fixture: z.enum(["baseline", "issues", "dynamic", "https_dynamic"]),
    resourceControl: z.enum(["verified", "fixture_lab"]).optional(),
    phases: z.array(z.object({ name: z.string().max(30), durationMs: z.number().int().nonnegative() })).max(12),
    requests: z.number().int().nonnegative(),
    responseBytes: z.number().int().nonnegative(),
    cpuMs: z.number().nonnegative().optional(),
    memoryPeakBytes: z.number().int().nonnegative().optional(),
    pageSignals: z.object({
      headings: z.array(z.string().max(140)).max(8),
      actions: z.array(z.string().max(100)).max(8),
      links: z.number().int().nonnegative(),
      contactLinks: z.number().int().nonnegative(),
      formCount: z.number().int().nonnegative(),
    }).optional(),
  }).optional(),
}).strict().superRefine(({ categories }, ctx) => {
  const seen = new Set();
  for (const [index, category] of categories.entries()) {
    if (seen.has(category.category)) {
      ctx.addIssue({ code: "custom", path: ["categories", index], message: "Categoria duplicada." });
    }
    seen.add(category.category);
    if (category.status === "evaluated" && category.findings.some((item) => item.category !== category.category)) {
      ctx.addIssue({ code: "custom", path: ["categories", index], message: "O achado pertence a outra categoria." });
    }
  }
});

export type AuditStatus = z.infer<typeof auditStatusSchema>;
export type AuditErrorCode = z.infer<typeof auditErrorCodeSchema>;
export type AuditResult = z.infer<typeof auditResultSchema>;
export type AuditJob = z.infer<typeof auditJobSchema>;
