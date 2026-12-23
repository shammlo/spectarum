import { defineConfig } from "@playwright/test";
import { auth, defineConfig as defineSpectarum } from "@spectarum/core";
import { spectarum } from "@spectarum/playwright";

const config = defineSpectarum({
  platforms: {
    api: {
      baseUrl: "http://api.test",
      auth: auth.login({ path: "/login", credentials: { email: "a@b.test", password: "x" } }),
    },
  },
  access: {
    platform: "api",
    provision: () => Promise.resolve({ email: "u@b.test", password: "x" }),
  },
  suites: {
    api: { unauthenticated: true, permissions: true },
    web: { a11y: true, boundaries: true, keyboard: true },
  },
});

// Only listed, never run: suite-defaults.test.ts reads which tests there are.
export default defineConfig(spectarum({ config, resources: {} }), {
  testDir: ".",
  testMatch: "*.pw.ts",
});
