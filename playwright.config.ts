import { randomBytes } from "node:crypto";
import { defineConfig, devices } from "@playwright/test";
import { testDatabaseUrl } from "./tests/database";

const baseURL = "http://127.0.0.1:3100";
const browser = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE;

export default defineConfig({
  testDir: "./tests/e2e",
  globalSetup: "./tests/e2e/setup.ts",
  workers: 1,
  forbidOnly: !!process.env.CI,
  use: {
    baseURL,
    trace: "retain-on-failure",
    launchOptions: browser ? { executablePath: browser } : {},
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } } },
    { name: "mobile", use: { ...devices["Pixel 7"], viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 } },
  ],
  webServer: {
    command: "pnpm --filter @eiaudit/web exec next start --hostname 127.0.0.1 --port 3100",
    url: baseURL,
    env: {
      DATABASE_URL: testDatabaseUrl(),
      BETTER_AUTH_URL: baseURL,
      BETTER_AUTH_SECRET: randomBytes(48).toString("base64url"),
      NEXT_TELEMETRY_DISABLED: "1",
    },
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
