import { randomBytes, randomUUID } from "node:crypto";
import { inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createAuth } from "../../apps/web/lib/auth";
import { findOwnedAudit, listOwnedAudits } from "../../packages/database";
import { account, audits, user } from "../../packages/database/schema";
import { connectTestDatabase, migrateTestDatabase, testDatabaseUrl } from "../database";

const origin = "http://localhost:3101";
const password = "fixture-password-only-01";
const emailA = `${randomUUID()}@example.test`;
const emailB = `${randomUUID()}@example.test`;
const users: string[] = [];
const connection = connectTestDatabase();
const { db } = connection;
const auth = createAuth({
  DATABASE_URL: testDatabaseUrl(),
  BETTER_AUTH_URL: origin,
  BETTER_AUTH_SECRET: randomBytes(48).toString("base64url"),
}, db);

function newClientIp() {
  return `2001:db8:${randomBytes(2).toString("hex")}:${randomBytes(2).toString("hex")}::1`;
}
function call(path: string, options: { body?: object; cookie?: string; from?: string; ip?: string } = {}) {
  const headers = new Headers({
    origin: options.from ?? origin,
    "x-eiaudit-peer": options.ip ?? newClientIp(),
    "content-type": "application/json",
  });
  if (options.cookie) headers.set("cookie", options.cookie);
  return auth.handler(new Request(`${origin}/api/auth/${path}`, {
    method: options.body ? "POST" : "GET",
    headers,
    body: options.body ? JSON.stringify(options.body) : undefined,
  }));
}

async function register(email: string) {
  const response = await call("sign-up/email", { body: { email, password, name: "Pessoa de teste" } });
  expect(response.status).toBe(200);
  const { user: accountUser } = await response.json();
  users.push(accountUser.id);
  const cookie = response.headers.getSetCookie().find((value) => value.startsWith("better-auth.session_token="));
  expect(cookie).toBeDefined();
  expect(cookie).toMatch(/HttpOnly/i);
  expect(cookie).toMatch(/SameSite=Lax/i);
  return { id: accountUser.id as string, cookie: cookie!.split(";")[0] };
}

beforeAll(async () => {
  await migrateTestDatabase(db);
  await migrateTestDatabase(db);
});
afterAll(async () => {
  try {
    if (users.length) await db.delete(user).where(inArray(user.id, users));
  } finally {
    await connection.client.end();
  }
});

describe("PostgreSQL and Better Auth", () => {
  it("applies migrations, hashes passwords and supports real login, sessions and logout", async () => {
    const registered = await register(emailA);
    const [credentials] = await db.select({ password: account.password }).from(account)
      .where(inArray(account.userId, [registered.id]));
    expect(credentials.password).toBeTruthy();
    expect(credentials.password).not.toBe(password);
    const session = await call("get-session", { cookie: registered.cookie });
    expect((await session.json()).user.id).toBe(registered.id);

    const invalid = await call("sign-in/email", { body: { email: emailA, password: "incorrect-password" } });
    expect(invalid.status).toBe(401);
    const login = await call("sign-in/email", { body: { email: emailA, password } });
    expect(login.status).toBe(200);
    expect(login.headers.getSetCookie()).toEqual(expect.arrayContaining([expect.stringContaining("HttpOnly")]));

    expect((await call("sign-out", { body: {}, cookie: registered.cookie })).status).toBe(200);
    expect(await (await call("get-session", { cookie: registered.cookie })).json()).toBeNull();
    expect(await (await call("get-session")).json()).toBeNull();
  });

  it("binds audit IDs and history to the owner and rejects invalid owners", async () => {
    const owner = await register(`${randomUUID()}@example.test`);
    const outsider = await register(emailB);
    const [audit] = await db.insert(audits).values({
      ownerId: owner.id,
      requestedUrl: "https://example.org/",
    }).returning();
    expect(audit.status).toBe("QUEUED");
    expect(await findOwnedAudit(owner.id, audit.id, db)).toMatchObject({ id: audit.id });
    expect(await findOwnedAudit(outsider.id, audit.id, db)).toBeUndefined();
    expect(await findOwnedAudit(owner.id, "invalid", db)).toBeUndefined();
    expect(await listOwnedAudits(outsider.id, db)).toHaveLength(0);
    expect(await listOwnedAudits(owner.id, db)).toHaveLength(1);
    await expect(db.insert(audits).values({ ownerId: randomUUID(), requestedUrl: "https://example.org" })).rejects.toThrow();
  });

  it("blocks untrusted origins and excessive login attempts", async () => {
    const body = { email: `${randomUUID()}@example.test`, password: "incorrect-password" };
    const foreign = await call("sign-in/email", { body: { ...body, email: emailA }, from: "https://other.example" });
    expect(foreign.status).toBe(403);

    const ip = newClientIp();
    for (let attempt = 0; attempt < 8; attempt++) {
      expect((await call("sign-in/email", { ip, body })).status).toBe(401);
    }
    expect((await call("sign-in/email", { ip: newClientIp(), body })).status).toBe(429);
  });
});

it("verifies addresses, resets passwords and revokes sessions through a captured mail transport", async () => {
  const sent: { kind: string; email: string; url: string }[] = [];
  const mailAuth = createAuth({
    DATABASE_URL: testDatabaseUrl(), BETTER_AUTH_URL: origin,
    BETTER_AUTH_SECRET: randomBytes(48).toString("base64url"),
  }, db, async (message) => { sent.push(message); });
  const email = `${randomUUID()}@example.test`;
  const peer = newClientIp();
  async function request(path: string, body?: object, cookie?: string) {
    return mailAuth.handler(new Request(new URL(path, origin), {
      method: body ? "POST" : "GET",
      headers: { origin, "content-type": "application/json", "x-eiaudit-peer": peer, ...(cookie ? { cookie } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    }));
  }
  const signup = await request("/api/auth/sign-up/email", { name: "Pessoa de teste", email, password });
  expect(signup.status).toBe(200);
  users.push((await signup.json()).user.id);
  expect(sent[0]).toMatchObject({ kind: "verification", email });
  expect((await request("/api/auth/sign-in/email", { email, password })).status).toBe(403);
  expect((await request(sent[0].url)).status).toBeLessThan(400);
  const login = await request("/api/auth/sign-in/email", { email, password });
  expect(login.status).toBe(200);
  const cookie = login.headers.getSetCookie().find((value) => value.startsWith("better-auth.session_token="))?.split(";")[0];
  expect(cookie).toBeDefined();
  expect((await request("/api/auth/request-password-reset", { email, redirectTo: `${origin}/login` })).status).toBe(200);
  const reset = sent.find((message) => message.kind === "reset");
  expect(reset?.email).toBe(email);
  const newPassword = "another-fixture-password-only-02";
  const token = new URL(reset!.url).pathname.split("/").at(-1);
  expect((await request("/api/auth/reset-password", { token, newPassword })).status).toBe(200);
  expect(await (await request("/api/auth/get-session", undefined, cookie)).json()).toBeNull();
  expect((await request("/api/auth/sign-in/email", { email, password: newPassword })).status).toBe(200);
});
