import { describe, expectTypeOf, it } from "vitest";
import { defineConfig, env, type PlatformName, type RegisteredConfig } from "../src/index.js";

const config = defineConfig({
  platforms: {
    admin: { baseUrl: env.url("ADMIN_API_URL") },
    partner: { baseUrl: "https://partner.example.com" },
  },
});

declare module "../src/index.js" {
  interface Register {
    config: typeof config;
  }
}

describe("Register", () => {
  it("makes platform names known project-wide", () => {
    expectTypeOf<PlatformName>().toEqualTypeOf<"admin" | "partner">();
    expectTypeOf<RegisteredConfig>().toEqualTypeOf<typeof config>();

    const ok: PlatformName = "partner";
    // @ts-expect-error not a registered platform
    const typo: PlatformName = "admn";
    void ok;
    void typo;
  });
});
