import { getDatabase } from "@eiaudit/database";
import { permitAuthAccountAttempt } from "@eiaudit/database/auth-limits";
import * as schema from "@eiaudit/database/schema";
import { signInSchema, signUpSchema } from "@eiaudit/shared/auth-input";
import { readAuthEnv } from "@eiaudit/shared/env";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { invitedBetaEmail } from "./auth-ingress";

type AuthMail = (message: { kind: "verification" | "reset"; email: string; url: string }) => Promise<void>;

export function createAuth(env = readAuthEnv(), db = getDatabase(), sendMail?: AuthMail) {
  const beta = process.env.EIAUDIT_PRIVATE_BETA === "1";
  return betterAuth({
    appName: "EiAudit",
    baseURL: env.BETTER_AUTH_URL,
    secret: env.BETTER_AUTH_SECRET,
    database: drizzleAdapter(db, { provider: "pg", schema, transaction: true }),
    emailAndPassword: {
      enabled: true, minPasswordLength: 12, maxPasswordLength: 128,
      requireEmailVerification: beta || Boolean(sendMail),
      revokeSessionsOnPasswordReset: true,
      ...(sendMail ? { sendResetPassword: async ({ user, url }) => sendMail({ kind: "reset", email: user.email, url }) } : {}),
    },
    ...(sendMail ? { emailVerification: {
      sendOnSignUp: true,
      sendVerificationEmail: async ({ user, url }) => sendMail({ kind: "verification", email: user.email, url }),
    } } : {}),
    session: { expiresIn: 60 * 60 * 24 * 7, updateAge: 60 * 60 * 24 },
    advanced: {
      useSecureCookies: env.BETTER_AUTH_URL.startsWith("https:"),
      disableCSRFCheck: false,
      disableOriginCheck: false,
      ipAddress: { ipAddressHeaders: ["x-eiaudit-peer"] },
    },
    rateLimit: {
      enabled: true,
      storage: "database",
      window: 60,
      max: 100,
      customRules: {
        "/sign-in/email": { window: 60, max: 8 },
        "/sign-up/email": { window: 60, max: 5 },
        "/request-password-reset": { window: 60, max: 5 },
      },
    },
    logger: { disabled: true },
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path === "/sign-up/email" || ctx.path === "/sign-in/email") {
          const input = ctx.path === "/sign-up/email" ? signUpSchema : signInSchema;
          const result = input.safeParse(ctx.body);
          if (!result.success) throw new APIError("BAD_REQUEST", { message: "Dados de autenticação inválidos." });
          const email = result.data.email;
          if (beta && (!invitedBetaEmail(email) || (ctx.path === "/sign-up/email" && !sendMail))) {
            throw new APIError("FORBIDDEN", { message: "Acesso indisponível." });
          }
          if (ctx.path === "/sign-in/email" && !await permitAuthAccountAttempt(email, env.BETTER_AUTH_SECRET, "sign-in", db)) {
            throw new APIError("TOO_MANY_REQUESTS", { message: "Muitas tentativas." });
          }
          return { context: { body: { ...ctx.body, ...result.data } } };
        }
        if (ctx.path === "/request-password-reset" && typeof ctx.body?.email === "string" &&
          !await permitAuthAccountAttempt(ctx.body.email, env.BETTER_AUTH_SECRET, "password-reset", db)) {
          throw new APIError("TOO_MANY_REQUESTS", { message: "Muitas tentativas." });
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
