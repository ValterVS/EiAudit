import { randomBytes } from "node:crypto";
import { defineConfig } from "@playwright/test";
import { testDatabaseUrl } from "./tests/database";

const baseURL = "http://127.0.0.1:3110";
const browser = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE;

export default defineConfig({
  testDir: "./tests/controlled-ui",
  globalSetup: "./tests/controlled-ui/setup.ts",
  workers: 1,
  forbidOnly: !!process.env.CI,
  timeout: 125_000,
  use: {
    baseURL,
    viewport: { width: 1440, height: 900 },
    launchOptions: browser ? { executablePath: browser } : {},
    trace: "retain-on-failure",
  },
  webServer: {
    command: "pnpm --filter @eiaudit/web exec next start --hostname 127.0.0.1 --port 3110",
    url: baseURL,
    env: {
      DATABASE_URL: testDatabaseUrl(),
      BETTER_AUTH_URL: baseURL,
      BETTER_AUTH_SECRET: randomBytes(48).toString("base64url"),
      EIAUDIT_AUDIT_MODE: "controlled",
      NEXT_TELEMETRY_DISABLED: "1",
    },
    reuseExistingServer: false,
  },
});
