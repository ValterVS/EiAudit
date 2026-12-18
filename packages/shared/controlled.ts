import { z } from "zod";
import { auditResultSchema } from "./audit.ts";

export const controlledFixtures = {
  baseline: "https://eiaudit-demo.example.org/",
  issues: "https://eiaudit-demo.example.org/problemas",
  dynamic: "http://eiaudit-demo.example.org/dinamica",
  https_dynamic: "https://eiaudit-demo.example.org/dinamica-segura",
} as const;
export const dynamicFinalUrl = new URL("/renderizada", controlledFixtures.dynamic).href;
export const httpsFinalUrl = new URL("/renderizada-segura", controlledFixtures.https_dynamic).href;
export const fixtureSchema = z.enum(["baseline", "issues", "dynamic", "https_dynamic"]);
export function fixtureFinalUrl(fixture: Fixture) {
  if (fixture === "https_dynamic") return httpsFinalUrl;
  return fixture === "dynamic" ? dynamicFinalUrl : controlledFixtures[fixture];
}
export const viewportSchema = z.enum(["desktop", "mobile"]);
export type Fixture = z.infer<typeof fixtureSchema>;
export type Viewport = z.infer<typeof viewportSchema>;

export const viewports = {
  desktop: { width: 1440, height: 900 },
  mobile: { width: 390, height: 844 },
} satisfies Record<Viewport, { width: number; height: number }>;
export const maxScreenshotBytes = 384 * 1024;
export const maxResultBytes = 128 * 1024;
export const maxExecutorBytes = 1_400_000;
export const auditTimeoutSeconds = 180;

export function fixtureForUrl(url: string): Fixture | undefined {
  return fixtureSchema.options.find((fixture) => controlledFixtures[fixture] === url);
}

export function controlledMode(values: Record<string, string | undefined> = process.env) {
  return values.EIAUDIT_AUDIT_MODE === "controlled";
}

export const executionSchema = z.object({
  version: z.literal(1),
  result: auditResultSchema,
  screenshots: z.array(z.object({
    viewport: viewportSchema,
    png: z.base64().max(Math.ceil(maxScreenshotBytes / 3) * 4),
  })).max(2),
}).strict().superRefine(({ screenshots }, ctx) => {
  if (new Set(screenshots.map(({ viewport }) => viewport)).size !== screenshots.length) {
    ctx.addIssue({ code: "custom", path: ["screenshots"], message: "Viewport duplicado." });
  }
});
export type AuditExecution = z.infer<typeof executionSchema>;
