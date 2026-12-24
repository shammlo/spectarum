import { spectarum } from "@spectarum/vitest/config";
import { defineConfig } from "vitest/config";

// The customer's app, apart from the API's suites: it needs an emulator and Appium. From the root,
// `pnpm mobile shop` starts both, builds the app, and runs this.

// The port the app calls, on the machine its emulator runs on.
process.env.DEMO_PORT ??= "4010";

export default defineConfig({
  test: {
    ...spectarum("./spectarum.setup.ts", { tags: ["smoke"], mobile: true }),
    globalSetup: ["./demo-server.ts"],
    include: ["mobile/**/*.test.ts"],
    // A case that signs in, orders and restarts takes longer than most.
    testTimeout: 180_000,
  },
});
