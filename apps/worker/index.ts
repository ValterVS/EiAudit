import { ExecutorError, verifyExecutor } from "@eiaudit/audit-engine";
import { connectDatabase } from "@eiaudit/database";
import { expireAbandonedAudits, openAuditQueue } from "@eiaudit/database/audit-work";
import { controlledMode } from "@eiaudit/shared/controlled";
import { readDatabaseEnv } from "@eiaudit/shared/env";
import { startAuditWorker } from "./consumer";

async function main() {
  if (!controlledMode()) {
    console.info("Processamento desativado. O worker opera exclusivamente em modo controlado.");
    return;
  }
  const { DATABASE_URL } = readDatabaseEnv();
  await verifyExecutor();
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
  console.error("Worker indisponível.", error instanceof ExecutorError ? error.code : "WORKER_START_FAILED");
  process.exitCode = 1;
});
