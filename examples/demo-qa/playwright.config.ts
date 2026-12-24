import { defineConfig } from "@playwright/test";
import { spectarum } from "@spectarum/playwright";
import {
  DEMO_CUSTOMERS,
  DEMO_PARTNER_KEY,
  DEMO_USERS,
} from "@spectarum-examples/demo-api/credentials";
import * as resources from "./resources.ts";
import config from "./spectarum.config.ts";

const port = 4012;

// Demo credentials only. A real project sets these in the environment (or a .env file).
process.env.API_URL ??= `http://localhost:${port}`;
process.env.ADMIN_EMAIL ??= DEMO_USERS.admin.email;
process.env.ADMIN_PASSWORD ??= DEMO_USERS.admin.password;
process.env.CUSTOMER_EMAIL ??= DEMO_CUSTOMERS.lena.email;
process.env.CUSTOMER_PASSWORD ??= DEMO_CUSTOMERS.lena.password;
process.env.OTHER_CUSTOMER_EMAIL ??= DEMO_CUSTOMERS.omar.email;
process.env.OTHER_CUSTOMER_PASSWORD ??= DEMO_CUSTOMERS.omar.password;
process.env.PARTNER_API_KEY ??= DEMO_PARTNER_KEY;

// One project per platform, so each runs on its own: `npx playwright test --project=partner`.
export default defineConfig(spectarum({ config, resources }), {
  // A module runs by its folder: `npx playwright test api/admin/staff`. api/ holds the API
  // tests, one folder per platform; web/ the browser tests.
  projects: [
    { name: "admin", testDir: "./api/admin" },
    { name: "customer", testDir: "./api/customer" },
    { name: "partner", testDir: "./api/partner" },
    { name: "web", testDir: "./web" },
  ],
  testMatch: "**/*.spec.ts", // the *.test.ts files are Vitest's
  fullyParallel: true,
  workers: 4,
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI ? [["github"], ["list"]] : "list",
  // Pages for the form suites are relative to the app, served with the API.
  use: { baseURL: process.env.API_URL, trace: "retain-on-failure" },
  globalTeardown: "./verify-no-leftovers.ts",
  webServer: {
    // The demo web app: both APIs under /api, and its forms under /app.
    command: "pnpm --filter @spectarum-examples/demo-web start",
    url: `http://localhost:${port}/health`,
    env: { PORT: String(port) },
    reuseExistingServer: false,
    stdout: "ignore",
  },
});
