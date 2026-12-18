import { setTimeout as delay } from "node:timers/promises";
import type { DiagnosisProvider } from "@eiaudit/ai";
import { prepareEvidence, validateDiagnosis } from "@eiaudit/ai/evidence";
import { findOwnedAudit, type getDatabase } from "@eiaudit/database";
import { findOwnedScreenshot, type openAuditQueue } from "@eiaudit/database/audit-work";
import { claimDiagnosis, reconcileDiagnosis, reserveDiagnosis, settleDiagnosis } from "@eiaudit/database/diagnosis";
import { auditIdSchema } from "@eiaudit/shared";
import { diagnosisVersion, reportQueue } from "@eiaudit/shared/diagnosis";
import type { DiagnosisConfig } from "@eiaudit/shared/diagnosis-config";

export function startReportWorker(
  queue: Awaited<ReturnType<typeof openAuditQueue>>, db: ReturnType<typeof getDatabase>,
  configuration: Exclude<DiagnosisConfig, { mode: "disabled" }>, provider: DiagnosisProvider, shutdown: AbortSignal,
) {
  return queue.work<unknown>(reportQueue, { localConcurrency: 1, batchSize: 1, pollingIntervalSeconds: 1 }, async ([job]) => {
    const data = job.data;
    if (!data || typeof data !== "object" || !("version" in data) || data.version !== diagnosisVersion ||
      !("reportId" in data) || data.reportId !== job.id || !auditIdSchema.safeParse(job.id).success) return;
    const report = await claimDiagnosis(job.id, db);
    if (!report) return;
    const start = performance.now();
    const owner = report.ownerId;
    const stop = AbortSignal.any([shutdown, job.signal, AbortSignal.timeout(60_000)]);
    let attempts = 0;
    function finish(outcome: Omit<Parameters<typeof settleDiagnosis>[1], "attempts" | "durationMs">) {
      return settleDiagnosis(job.id, { ...outcome, attempts, durationMs: Math.round(performance.now() - start) }, db);
    }

    try {
      if (report.profile !== configuration.profile || report.mode !== configuration.mode) {
        await finish({ status: "UNAVAILABLE", error: "CONFIGURATION" });
        return;
      }
      const technical = await findOwnedAudit(owner, report.auditId, db);
      if (!technical?.fixture || !technical.result || !["COMPLETED", "PARTIAL"].includes(technical.status)) {
        await finish({ status: "UNAVAILABLE", error: "NO_EVIDENCE" });
        return;
      }
      const frames = await Promise.all(technical.screenshots.map(async (viewport) => ({
        viewport, png: await findOwnedScreenshot(owner, report.auditId, viewport, db),
      })));
      const evidence = await prepareEvidence(technical.result, frames.flatMap(({ viewport, png }) => png ? [{ viewport, png }] : []));
      for (let attempt = 1; attempt <= 2; attempt++) {
        stop.throwIfAborted();
        if (configuration.mode === "live" && !(await reserveDiagnosis(configuration, job.id, owner, attempt, db))) {
          await finish({ status: "UNAVAILABLE", error: "BUDGET_EXHAUSTED" });
          return;
        }
        attempts = attempt;
        const signal = AbortSignal.any([stop, AbortSignal.timeout(20_000)]);
        const output = await provider(evidence, signal).catch(() => ({
          outcome: "error" as const, code: signal.aborted ? "TIMEOUT" as const : "PROVIDER_UNAVAILABLE" as const,
        }));
        if (configuration.mode === "live" &&
          !(await reconcileDiagnosis(configuration, job.id, attempt, "usage" in output ? output.usage : undefined, db, "countingMismatch" in output && output.countingMismatch === true))) {
          await finish({ status: "UNAVAILABLE", error: "CONFIGURATION" });
          return;
        }
        stop.throwIfAborted();
        if (output.outcome === "response") {
          const result = validateDiagnosis(output.value, evidence.refs);
          const used = new Set([...result.problems, ...result.recommendations.flatMap(({ references }) => references)]);
          const evidenceLabels = Object.fromEntries([...evidence.refs.values()].filter(({ id }) => used.has(id))
            .map(({ id, label }) => [id, label || id]));
          await finish({ status: "COMPLETED", result, evidenceLabels });
          return;
        }
        if (attempt < 2 && (("retry" in output && output.retry) || (signal.aborted && !stop.aborted))) {
          await delay(350, undefined, { signal: stop });
        } else {
          await finish({ status: ["CONFIGURATION", "PROVIDER_UNAVAILABLE"].includes(output.code) ? "UNAVAILABLE" : "FAILED",
            error: output.code });
          return;
        }
      }
    } catch (error) {
      const evidenceMissing = error instanceof Error && error.message === "NO_EVIDENCE";
      await finish(stop.aborted ? { status: "UNAVAILABLE", error: "INTERRUPTED" }
        : evidenceMissing ? { status: "UNAVAILABLE", error: "NO_EVIDENCE" }
          : { status: "FAILED", error: "INVALID_OUTPUT" });
    }
  });
}
