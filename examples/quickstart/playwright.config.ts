// playwright.config.ts
import { defineConfig } from "@playwright/test";
import { spectarum } from "@spectarum/playwright";
import * as resources from "./resources/index.ts";
import config from "./spectarum.config.ts";

export default defineConfig(spectarum({ config, resources }), {
  testDir: "./tests",
  fullyParallel: true,
});
