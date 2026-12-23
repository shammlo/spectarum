import { spectarum } from "@spectarum/vitest/config";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    ...spectarum({ mobile: true }),
    include: ["mobile/**/*.test.ts"],
  },
});
