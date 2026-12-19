import { defineConfig } from "@playwright/test";

// demo-web's signup suite, unchanged, against this app's signup page.
const port = 4015;

export default defineConfig({
  testDir: "../demo-web/tests",
  testMatch: ["signup-suite.spec.ts"],
  fullyParallel: true,
  workers: 4,
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI ? [["github"], ["list"]] : "list",
  use: { baseURL: `http://localhost:${port}`, trace: "retain-on-failure" },
  webServer: {
    command: "pnpm start",
    url: `http://localhost:${port}/health`,
    env: { PORT: String(port) },
    reuseExistingServer: false,
    stdout: "ignore",
    timeout: 120_000,
  },
});
