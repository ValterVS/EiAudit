import { startAuditWorker } from "../../apps/worker/consumer";
import { executeFixtureLab } from "../../packages/audit-engine/executor";
import { openAuditQueue } from "../../packages/database/audit-work";
import { connectTestDatabase, testDatabaseUrl } from "../database";

const db = connectTestDatabase();
const boss = await openAuditQueue(testDatabaseUrl(), true);
const shutdown = new AbortController();
process.once("SIGTERM", () => shutdown.abort());
try {
  await startAuditWorker(boss, db.db, shutdown.signal, executeFixtureLab);
  console.info("Worker EiAudit pronto para o laboratório de testes.");
  if (!shutdown.signal.aborted) await new Promise<void>((resolve) => shutdown.signal.addEventListener("abort", () => resolve()));
} finally {
  await boss.stop({ graceful: true, timeout: 12_000 });
  await db.client.end();
}
