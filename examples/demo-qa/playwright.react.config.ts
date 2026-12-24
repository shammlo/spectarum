import { defineConfig } from "@playwright/test";
import { spectarum } from "@spectarum/playwright";
import {
  DEMO_CUSTOMERS,
  DEMO_PARTNER_KEY,
  DEMO_USERS,
} from "@spectarum-examples/demo-api/credentials";
import * as resources from "./resources.ts";
import config from "./spectarum.config.ts";

// The same web specs as playwright.config.ts's `web` project, against the React app
// (examples/demo-web-react: shadcn/ui on Base UI) instead of the plain HTML one. Same URLs, same
// labels, other markup: `pnpm qa:web:react`. web-react/ holds the specs of the pages only the
// React app has.
const port = 4013;

process.env.API_URL ??= `http://localhost:${port}`;
process.env.ADMIN_EMAIL ??= DEMO_USERS.admin.email;
process.env.ADMIN_PASSWORD ??= DEMO_USERS.admin.password;
process.env.CUSTOMER_EMAIL ??= DEMO_CUSTOMERS.lena.email;
process.env.CUSTOMER_PASSWORD ??= DEMO_CUSTOMERS.lena.password;
process.env.OTHER_CUSTOMER_EMAIL ??= DEMO_CUSTOMERS.omar.email;
process.env.OTHER_CUSTOMER_PASSWORD ??= DEMO_CUSTOMERS.omar.password;
process.env.PARTNER_API_KEY ??= DEMO_PARTNER_KEY;
// Specs that differ between the two apps read this (the React app's row actions menu).
process.env.DEMO_WEB_KIT = "react";

export default defineConfig(spectarum({ config, resources }), {
  projects: [
    // The specs both apps share.
    { name: "web-react", testDir: "./web" },
    // The pages only the React app has: lists, detail pages, dialogs and flows.
    { name: "react-pages", testDir: "./web-react", testIgnore: "**/sign-in/**" },
    // Signing in through the login page types a real password: no trace or video keeps it.
    {
      name: "react-sign-in",
      testDir: "./web-react/sign-in",
      use: { trace: "off", video: "off" },
    },
  ],
  testMatch: "**/*.spec.ts",
  fullyParallel: true,
  workers: 4,
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI ? [["github"], ["list"]] : "list",
  use: { baseURL: process.env.API_URL, trace: "retain-on-failure" },
  globalTeardown: "./verify-no-leftovers.ts",
  webServer: {
    // Builds the React app, then serves it under /app with the demo API under /api.
    command: "pnpm --filter @spectarum-examples/demo-web-react start",
    url: `http://localhost:${port}/health`,
    env: { PORT: String(port) },
    reuseExistingServer: false,
    stdout: "ignore",
    timeout: 120_000,
  },
});
