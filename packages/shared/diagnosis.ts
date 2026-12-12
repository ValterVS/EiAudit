import { z } from "zod";
import { auditCategorySchema } from "./audit.ts";

export const diagnosisVersion = 1;
export const promptVersion = "report-1";
export const reportQueue = "report-diagnosis-v1";
export const diagnosisStatuses = ["QUEUED", "RUNNING", "COMPLETED", "FAILED", "UNAVAILABLE"] as const;
export type DiagnosisStatus = typeof diagnosisStatuses[number];

const advisoryText = (max: number) => z.string().trim().min(1).max(max);
export const diagnosisSchema = z.object({
  version: z.literal(diagnosisVersion),
  summary: advisoryText(900),
  assessment: z.enum(["prioridades_identificadas", "ajustes_pontuais", "evidencia_insuficiente"]),
  problems: z.array(z.string()).max(6),
  recommendations: z.array(z.object({
    title: advisoryText(120),
    category: auditCategorySchema,
    priority: z.enum(["high", "medium", "low"]),
    kind: z.enum(["grounded", "interpretive"]),
    references: z.array(z.string()).min(1).max(6),
    reason: advisoryText(420),
    correction: advisoryText(560),
    complexity: z.enum(["low", "medium", "high", "unknown"]),
  }).strict()).max(10),
  limitations: z.array(advisoryText(320)).min(1).max(5),
}).strict();

export type Diagnosis = z.infer<typeof diagnosisSchema>;
export const providerUsageSchema = z.object({
  input: z.number().int().nonnegative().max(2_000_000),
  output: z.number().int().nonnegative().max(2_000_000),
  reasoning: z.number().int().nonnegative().max(2_000_000).nullable(),
}).strict().refine(({ output, reasoning }) => reasoning === null || reasoning <= output);
export type ProviderUsage = z.infer<typeof providerUsageSchema>;

export const diagnosisErrors = [
  "REFUSED", "INCOMPLETE", "INVALID_OUTPUT", "TIMEOUT", "PROVIDER_UNAVAILABLE",
  "BUDGET_EXHAUSTED", "CONFIGURATION", "NO_EVIDENCE", "INTERRUPTED",
] as const;
export type DiagnosisError = typeof diagnosisErrors[number];

export const diagnosisErrorText: Record<DiagnosisError, string> = {
  REFUSED: "O provedor recusou a análise.",
  INCOMPLETE: "O provedor retornou uma análise incompleta.",
  INVALID_OUTPUT: "A análise não passou pela validação das evidências.",
  TIMEOUT: "A análise atingiu o limite de tempo.",
  PROVIDER_UNAVAILABLE: "O provedor de análise está indisponível.",
  BUDGET_EXHAUSTED: "O orçamento de análise disponível foi atingido.",
  CONFIGURATION: "A configuração da análise mudou ou está indisponível.",
  NO_EVIDENCE: "As evidências disponíveis são insuficientes para gerar o diagnóstico.",
  INTERRUPTED: "O processamento foi interrompido.",
};
