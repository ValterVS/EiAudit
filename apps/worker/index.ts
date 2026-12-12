import { ExecutorError, reapExpiredDynamicVolumes, verifyExecutor } from "@eiaudit/audit-engine";
import { connectDatabase } from "@eiaudit/database";
import { expireAbandonedAudits, openAuditQueue } from "@eiaudit/database/audit-work";
import { controlledMode } from "@eiaudit/shared/controlled";
import { readDatabaseEnv } from "@eiaudit/shared/env";
import { startAuditWorker } from "./consumer";
import { diagnosePublicHost } from "../../packages/audit-engine/public-diagnostic";

async function main() {
  if (process.env.EIAUDIT_AUDIT_MODE === "public") {
    const { dockerControllers, executor } = await diagnosePublicHost();
    if (!dockerControllers) throw new ExecutorError("RESOURCE_LIMITS_UNAVAILABLE");
    if (executor !== "VERIFIED") throw new Error("PUBLIC_EXECUTOR_UNVERIFIED");
    throw new Error("PUBLIC_EGRESS_UNVERIFIED");
  }
  if (!controlledMode()) {
    console.info("Processamento desativado. O worker opera exclusivamente em modo controlado.");
    return;
  }
  const { DATABASE_URL } = readDatabaseEnv();
  await verifyExecutor();
  await reapExpiredDynamicVolumes();
  const { client, db } = connectDatabase(DATABASE_URL);
  const shutdown = new AbortController();
  process.once("SIGINT", () => shutdown.abort());
  process.once("SIGTERM", () => shutdown.abort());

  try {
    const queue = await openAuditQueue(DATABASE_URL, true);
    try {
      await expireAbandonedAudits(db);
      const collect = setInterval(() => void expireAbandonedAudits(db).catch(() => {
        console.error("Falha temporária na reconciliação de auditorias.");
      }), 30_000);
      try {
        await startAuditWorker(queue, db, shutdown.signal);
        console.info("Worker EiAudit pronto para auditorias controladas.");
        if (!shutdown.signal.aborted) {
          await new Promise<void>((resolve) => shutdown.signal.addEventListener("abort", () => resolve(), { once: true }));
        }
      } finally {
        clearInterval(collect);
      }
    } finally {
      shutdown.abort();
      await queue.stop({ graceful: true, timeout: 12_000 });
    }
  } finally {
    await client.end();
  }
}

main().catch((error: unknown) => {
  console.error("Worker indisponível.", error instanceof ExecutorError ? error.code :
    error instanceof Error && ["PUBLIC_EGRESS_UNVERIFIED", "PUBLIC_EXECUTOR_UNVERIFIED"].includes(error.message)
      ? error.message : "WORKER_START_FAILED");
  process.exitCode = 1;
});
