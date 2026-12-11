import { config } from "dotenv";
import { fileURLToPath } from "node:url";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { readDatabaseEnv } from "@eiaudit/shared/env";
import { connectDatabase } from "./index";

config({ path: fileURLToPath(new URL("../../.env", import.meta.url)), quiet: true });
const { client, db } = connectDatabase(readDatabaseEnv().DATABASE_URL, 1);
try {
  await migrate(db, { migrationsFolder: fileURLToPath(new URL("./migrations", import.meta.url)) });
  console.info("Migrações aplicadas.");
} catch {
  console.error("Falha nas migrações. Confira a conexão e as permissões do PostgreSQL.");
  process.exitCode = 1;
} finally {
  await client.end();
}
