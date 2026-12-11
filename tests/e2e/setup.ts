import { connectTestDatabase, migrateTestDatabase } from "../database";

export default async function setup() {
  const { client, db } = connectTestDatabase();
  try {
    await migrateTestDatabase(db);
    // This dedicated test database can retain auth buckets between local runs.
    await client`delete from rate_limit`;
  } finally {
    await client.end();
  }
}
