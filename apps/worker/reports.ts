import { createOpenAiClient, openAiProvider, simulatedProvider } from "@eiaudit/ai";
import { connectDatabase } from "@eiaudit/database";
import { openAuditQueue } from "@eiaudit/database/audit-work";
import { expireDiagnoses } from "@eiaudit/database/diagnosis";
import { reportQueue } from "@eiaudit/shared/diagnosis";
import { diagnosisConfig } from "@eiaudit/shared/diagnosis-config";
import { readDatabaseEnv } from "@eiaudit/shared/env";
import { startReportWorker } from "./report-consumer";

async function main() {
  const config = diagnosisConfig();
  if (config.mode === "disabled") {
    console.info(config.invalid ? "Configuração de diagnóstico indisponível." : "Diagnóstico desativado.");
    if (config.invalid) process.exitCode = 1;
    return;
  }
  const key = process.env.OPENAI_API_KEY;
  if (config.mode === "live" && !key) throw new Error("MISSING_PROVIDER_CONFIGURATION");
  const provider = config.mode === "simulated" ? simulatedProvider : openAiProvider(config, createOpenAiClient(key!));
  const { DATABASE_URL } = readDatabaseEnv();
  const { client, db } = connectDatabase(DATABASE_URL);
  const shutdown = new AbortController();
  process.once("SIGTERM", () => shutdown.abort());
  process.once("SIGINT", () => shutdown.abort());
  try {
    const queue = await openAuditQueue(DATABASE_URL, true, reportQueue);
    try {
      await expireDiagnoses(db);
      const cleanup = setInterval(() => void expireDiagnoses(db).catch(() => {
        console.error("Falha temporária ao reconciliar diagnósticos.");
      }), 60_000);
      try {
        await startReportWorker(queue, db, config, provider, shutdown.signal);
        console.info("Worker de diagnóstico pronto.");
        if (!shutdown.signal.aborted) {
          await new Promise<void>((resolve) => shutdown.signal.addEventListener("abort", () => resolve(), { once: true }));
        }
      } finally {
        clearInterval(cleanup);
      }
    } finally {
      shutdown.abort();
      await queue.stop({ graceful: true, timeout: 12_000 });
    }
  } finally {
    await client.end();
  }
}

main().catch(() => {
  console.error("Worker de diagnóstico indisponível.");
  process.exitCode = 1;
});
