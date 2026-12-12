import { spawn } from "node:child_process";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import prepareDatabase from "../e2e/setup";
import { testDatabaseUrl } from "../database";

export default async function setup() {
  await prepareDatabase();
  const script = process.env.EIAUDIT_FIXTURE_LAB === "1" ? "tests/controlled-ui/worker.ts" : "apps/worker/index.ts";
  const worker = spawn(process.execPath, ["--import", "tsx", script], {
    env: { ...process.env, DATABASE_URL: testDatabaseUrl(), EIAUDIT_AUDIT_MODE: "controlled" },
    stdio: ["ignore", "pipe", "inherit"],
  });
  const stopped = once(worker, "close");
  const halt = async () => {
    if (worker.exitCode === null && worker.signalCode === null) worker.kill("SIGTERM");
    await Promise.race([stopped, delay(15_000, undefined, { ref: false })]);
    if (worker.exitCode === null && worker.signalCode === null) worker.kill("SIGKILL");
  };
  try {
    let output = "";
    await Promise.race([
      new Promise<void>((resolve) => worker.stdout.on("data", (data) => {
        output = (output + String(data)).slice(-500);
        if (output.includes("Worker EiAudit pronto")) resolve();
      })),
      stopped.then(() => { throw new Error("O worker encerrou antes do teste."); }),
      delay(60_000, undefined, { ref: false }).then(() => { throw new Error("O worker não iniciou no prazo."); }),
    ]);
    return halt;
  } catch (error) {
    await halt();
    throw error;
  }
}
