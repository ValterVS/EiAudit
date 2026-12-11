import { executeControlledAudit, ExecutorError } from "@eiaudit/audit-engine";
import type { getDatabase } from "@eiaudit/database";
import {
  auditQueue, claimAudit, finishAudit, isCurrentAttempt, markAuditFailed, maxAttempts,
  type openAuditQueue,
} from "@eiaudit/database/audit-work";
import { auditJobSchema } from "@eiaudit/shared";

export function startAuditWorker(
  queue: Awaited<ReturnType<typeof openAuditQueue>>,
  db: ReturnType<typeof getDatabase>,
  shutdown: AbortSignal,
  run = executeControlledAudit,
) {
  return queue.work<unknown, void, { localConcurrency: 1; batchSize: 1; pollingIntervalSeconds: 1 }>(
    auditQueue, { localConcurrency: 1, batchSize: 1, pollingIntervalSeconds: 1 }, async ([job]) => {
      const data = auditJobSchema.safeParse(job.data);
      if (!data.success || data.data.auditId !== job.id) return;
      const id = job.id;
      const attempt = job.retryCount + 1;
      const fixture = await claimAudit(id, attempt, db);
      if (!fixture) return;
      const cancellation = new AbortController();
      const signal = AbortSignal.any([cancellation.signal, shutdown, job.signal]);
      let checking = false;
      const monitor = setInterval(async () => {
        if (checking || signal.aborted) return;
        checking = true;
        try {
          if (!(await isCurrentAttempt(id, attempt, db))) cancellation.abort();
        } catch {
          cancellation.abort();
        } finally {
          checking = false;
        }
      }, 1_500);

      try {
        const result = await run(fixture, signal);
        if (signal.aborted) throw new ExecutorError("TIMEOUT");
        const status = await finishAudit(id, attempt, fixture, result, db);
        if (status) console.info("Auditoria processada", { status, attempt, durationMs: result.result.execution?.durationMs });
      } catch (error) {
        if (!(await isCurrentAttempt(id, attempt, db))) return;
        const code = error instanceof ExecutorError ? error.code : "INTERNAL_ERROR";
        const retry = shutdown.aborted || job.signal.aborted || code === "EXECUTOR_UNAVAILABLE";
        if (retry && attempt < maxAttempts) throw new Error("AUDIT_RETRY");
        await markAuditFailed(id, attempt, code, db);
        console.info("Auditoria encerrada", { status: "FAILED", attempt, code });
      } finally {
        clearInterval(monitor);
      }
    },
  );
}
