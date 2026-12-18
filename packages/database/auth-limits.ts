import { createHmac } from "node:crypto";
import { sql } from "drizzle-orm";
import { getDatabase } from "./index.ts";
import { rateLimit } from "./schema.ts";

export async function permitAuthAccountAttempt(
  email: string, secret: string, endpoint: "sign-in" | "password-reset", db = getDatabase(),
) {
  const key = `account-${endpoint}-${createHmac("sha256", secret).update(email.toLowerCase()).digest("hex")}`;
  const minute = Math.floor(Date.now() / 60_000) * 60_000;
  const sameWindow = sql`${rateLimit.lastRequest} >= ${minute}`;
  const [bucket] = await db.insert(rateLimit).values({ id: key, key, lastRequest: minute, count: 1 })
    .onConflictDoUpdate({
      target: rateLimit.key,
      set: { count: sql`case when ${sameWindow} then least(${rateLimit.count} + 1, 20) else 1 end`, lastRequest: minute },
    }).returning({ count: rateLimit.count });
  return bucket.count <= (endpoint === "sign-in" ? 8 : 3);
}
