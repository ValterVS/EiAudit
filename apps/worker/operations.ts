import { connectDatabase } from "@eiaudit/database";
import { grantCredits } from "@eiaudit/database/credits";
import { auditRetentionDays, purgeExpiredAudits } from "@eiaudit/database/retention";
import { readDatabaseEnv } from "@eiaudit/shared/env";

async function main() {
  const [command, ownerId, amount, key] = process.argv.slice(2);
  const { client, db } = connectDatabase(readDatabaseEnv().DATABASE_URL);
  try {
    if (command === "grant" && ownerId && amount && key && /^[1-9]\d{0,4}$/.test(amount)) {
      if (!await grantCredits(ownerId, Number(amount), key, db)) throw new Error("CREDIT_GRANT_REJECTED");
      console.info("Concessão de créditos registrada.");
    } else if (command === "purge" && !ownerId) {
      const days = auditRetentionDays();
      if (!days) throw new Error("RETENTION_NOT_CONFIGURED");
      let total = 0;
      let batch: number;
      do {
        batch = await purgeExpiredAudits(days, db);
        total += batch;
      } while (batch === 100);
      console.info("Relatórios expirados removidos.", { total });
    } else throw new Error("INVALID_OPERATION");
  } finally {
    await client.end();
  }
}

main().catch(() => {
  console.error("Operação recusada. Confira os argumentos e a configuração.");
  process.exitCode = 1;
});
