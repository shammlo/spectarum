import { spectarum } from "@spectarum/vitest/config";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    ...spectarum("./spectarum.setup.ts", { tags: ["smoke"] }),
    globalSetup: ["./demo-server.ts"],
    // One project per platform, so each runs on its own: `npx vitest run --project partner`.
    projects: [
      { extends: true, test: { name: "admin", include: ["api/admin/vitest/**/*.test.ts"] } },
      { extends: true, test: { name: "customer", include: ["api/customer/vitest/**/*.test.ts"] } },
      { extends: true, test: { name: "partner", include: ["api/partner/vitest/**/*.test.ts"] } },
    ],
  },
});
