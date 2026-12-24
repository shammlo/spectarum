// spectarum.config.ts
import { auth, defineConfig, env } from "@spectarum/core";
import type * as resources from "./resources/index.ts";

const config = defineConfig({
  platforms: {
    api: {
      baseUrl: env.url("API_URL"),
      prefix: "/api/v1",
      auth: auth.login({
        path: "/auth/login",
        credentials: { email: env("API_EMAIL"), password: env.secret("API_PASSWORD") },
      }),
      response: { unwrap: "data" }, // records arrive as { data: … }
    },
  },
});

export default config;

// Makes platform and resource names known everywhere: typos fail to compile.
declare module "@spectarum/core" {
  interface Register {
    config: typeof config;
    resources: typeof resources;
  }
}
