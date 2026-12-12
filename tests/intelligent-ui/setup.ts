import { spawn } from "node:child_process";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import startTechnicalWorker from "../controlled-ui/setup";

export default async function setup() {
  const stopTechnical = await startTechnicalWorker();
  const worker = spawn(process.execPath, ["--import", "tsx", "tests/intelligent-ui/worker.ts"], {
    stdio: ["ignore", "pipe", "inherit"],
  });
  const stopped = once(worker, "close");
  const stop = async () => {
    if (worker.exitCode === null && worker.signalCode === null) worker.kill("SIGTERM");
    await Promise.race([stopped, delay(12_000, undefined, { ref: false })]);
    if (worker.exitCode === null && worker.signalCode === null) {
      worker.kill("SIGKILL");
      await stopped;
    }
    await stopTechnical();
  };
  try {
    await Promise.race([
      new Promise<void>((resolve) => worker.stdout.on("data", (data) => {
        if (String(data).includes("Diagnóstico de teste pronto")) resolve();
      })),
      stopped.then(() => { throw new Error("O worker de diagnóstico encerrou antes do teste."); }),
      delay(30_000, undefined, { ref: false }).then(() => { throw new Error("O worker de diagnóstico não iniciou."); }),
    ]);
    return stop;
  } catch (error) {
    await stop();
    throw error;
  }
}
