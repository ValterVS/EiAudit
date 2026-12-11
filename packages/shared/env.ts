import { z } from "zod";

const database = z.object({ DATABASE_URL: z.url({ protocol: /^postgres(?:ql)?$/ }) });
const origin = z.url({ protocol: /^https?$/ }).refine((value) => {
  const url = new URL(value);
  return !url.username && !url.password && url.pathname === "/" && !url.search && !url.hash;
});
const auth = database.extend({
  BETTER_AUTH_URL: origin.transform((value) => new URL(value).origin),
  BETTER_AUTH_SECRET: z.string().min(32).regex(/^[^\s]+$/u)
    .refine((value) => new Set(value).size >= 12),
});

function read<T>(schema: z.ZodType<T>, values: Record<string, string | undefined>): T {
  const result = schema.safeParse(values);
  if (!result.success) {
    const fields = [...new Set(result.error.issues.map((issue) => issue.path[0]))];
    throw new Error(`Configuração inválida ou ausente: ${fields.join(", ")}.`);
  }
  return result.data;
}

export function readDatabaseEnv(values: Record<string, string | undefined> = process.env) {
  return read(database, values);
}

export function readAuthEnv(values: Record<string, string | undefined> = process.env) {
  const config = read(auth, values);
  const url = new URL(config.BETTER_AUTH_URL);
  if (url.protocol !== "https:" && !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) {
    throw new Error("BETTER_AUTH_URL exige HTTPS fora do loopback.");
  }
  return config;
}
