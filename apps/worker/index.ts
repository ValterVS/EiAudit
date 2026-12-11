import { readDatabaseEnv } from "@eiaudit/shared/env";

// This process reserves the worker entry point without consuming queue jobs.
readDatabaseEnv();
console.info("Worker EiAudit em espera. O processamento de auditorias está desativado.");

const idle = setInterval(() => {}, 60_000);
function shutdown() {
  clearInterval(idle);
}
process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
