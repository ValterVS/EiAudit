import { defineConfig } from "@playwright/test";
import controlled from "./playwright.controlled.config";

const webServer = controlled.webServer;
if (!webServer || Array.isArray(webServer)) throw new Error("Expected one controlled test server");
export default defineConfig({
  ...controlled,
  testDir: "./tests/intelligent-ui",
  globalSetup: "./tests/intelligent-ui/setup.ts",
  timeout: 165_000,
  webServer: {
    ...webServer,
    env: { ...webServer.env, EIAUDIT_AI_MODE: "simulated", EIAUDIT_AI_SIMULATION: "1" },
  },
});
