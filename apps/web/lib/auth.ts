import { getDatabase } from "@eiaudit/database";
import * as schema from "@eiaudit/database/schema";
import { signInSchema, signUpSchema } from "@eiaudit/shared/auth-input";
import { readAuthEnv } from "@eiaudit/shared/env";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError, createAuthMiddleware } from "better-auth/api";

export function createAuth(env = readAuthEnv(), db = getDatabase()) {
  return betterAuth({
    appName: "EiAudit",
    baseURL: env.BETTER_AUTH_URL,
    secret: env.BETTER_AUTH_SECRET,
    database: drizzleAdapter(db, { provider: "pg", schema, transaction: true }),
    emailAndPassword: { enabled: true, minPasswordLength: 12, maxPasswordLength: 128 },
    session: { expiresIn: 60 * 60 * 24 * 7, updateAge: 60 * 60 * 24 },
    advanced: {
      useSecureCookies: env.BETTER_AUTH_URL.startsWith("https:"),
      disableCSRFCheck: false,
      disableOriginCheck: false,
      ipAddress: { ipAddressHeaders: ["x-forwarded-for"] },
    },
    rateLimit: {
      enabled: true,
      storage: "database",
      window: 60,
      max: 100,
      customRules: {
        "/sign-in/email": { window: 60, max: 8 },
        "/sign-up/email": { window: 60, max: 5 },
      },
    },
    logger: { disabled: true },
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path === "/sign-up/email" || ctx.path === "/sign-in/email") {
          const input = ctx.path === "/sign-up/email" ? signUpSchema : signInSchema;
          const result = input.safeParse(ctx.body);
          if (!result.success) throw new APIError("BAD_REQUEST", { message: "Dados de autenticação inválidos." });
          return { context: { body: { ...ctx.body, ...result.data } } };
        }
      }),
    },
  });
}

let auth: ReturnType<typeof createAuth> | undefined;
export function getAuth() {
  auth ??= createAuth();
  return auth;
}
