import { spectarum } from "@spectarum/vitest/config";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // mobile: one test file at a time on the device, and time for an app to start.
    ...spectarum("./spectarum.setup.ts", { mobile: true }),
    include: ["mobile/**/*.test.ts"],
    // The visit form has ten fields, pickers among them: over two minutes on GitHub's emulator.
    testTimeout: 240_000,
  },
});
