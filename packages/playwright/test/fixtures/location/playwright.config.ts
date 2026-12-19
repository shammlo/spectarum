import { defineConfig } from "@playwright/test";

// Only listed, never run: location.test.ts reads where Playwright says each test is.
export default defineConfig({ testDir: ".", testMatch: "*.pw.ts" });
