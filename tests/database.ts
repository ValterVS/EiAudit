import { config } from "dotenv";
import { fileURLToPath } from "node:url";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { connectDatabase } from "../packages/database/index";

config({ path: fileURLToPath(new URL("../.env", import.meta.url)), quiet: true });

export function testDatabaseUrl() {
  const configured = process.env.TEST_DATABASE_URL;
  if (!configured || !new URL(configured).pathname.endsWith("_test")) {
    throw new Error("Defina TEST_DATABASE_URL para um banco PostgreSQL dedicado com nome terminado em _test.");
  }
  return configured;
}

export function connectTestDatabase() {
  return connectDatabase(testDatabaseUrl());
}

export async function migrateTestDatabase(db: ReturnType<typeof connectTestDatabase>["db"]) {
  await migrate(db, { migrationsFolder: fileURLToPath(new URL("../packages/database/migrations", import.meta.url)) });
}
