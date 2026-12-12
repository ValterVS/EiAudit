import { simulatedProvider } from "../../packages/ai/provider";
import { startReportWorker } from "../../apps/worker/report-consumer";
import { openAuditQueue } from "../../packages/database/audit-work";
import { diagnosisConfig } from "../../packages/shared/diagnosis-config";
import { reportQueue } from "../../packages/shared/diagnosis";
import { connectTestDatabase, testDatabaseUrl } from "../database";

const config = diagnosisConfig({ EIAUDIT_AI_MODE: "simulated", EIAUDIT_AI_SIMULATION: "1" });
if (config.mode !== "simulated") throw new Error("Expected simulation");
const { client, db } = connectTestDatabase();
const queue = await openAuditQueue(testDatabaseUrl(), true, reportQueue);
const shutdown = new AbortController();
process.once("SIGTERM", () => shutdown.abort());
try {
  let first = true;
  await startReportWorker(queue, db, config, (evidence, signal) => {
    if (!first) return simulatedProvider(evidence, signal);
    first = false;
    return Promise.resolve({ outcome: "error", code: "REFUSED" });
  }, shutdown.signal);
  console.info("Diagnóstico de teste pronto.");
  if (!shutdown.signal.aborted) await new Promise<void>((resolve) => shutdown.signal.addEventListener("abort", () => resolve()));
} finally {
  await queue.stop({ graceful: true, timeout: 10_000 });
  await client.end();
}
