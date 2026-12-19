// vitest.config.ts
import { spectarum } from "@spectarum/vitest/config";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: { ...spectarum("./spectarum.setup.ts"), include: ["unit/**/*.test.ts"] },
});
