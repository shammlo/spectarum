import { createApp } from "@spectarum-examples/demo-api";
import { DEMO_USERS } from "@spectarum-examples/demo-api/credentials";
import { describe, expect, it } from "vitest";
import {
  auth,
  ConfigError,
  defineConfig,
  env,
  errorAdapters,
  fetchTransport,
  HttpClient,
  type KeyCase,
  resolveConfig,
} from "../../src/index.js";
import { rejection } from "./rejection.js";

const config = defineConfig({
  platforms: {
    admin: {
      baseUrl: "http://store.test",
      prefix: "/api/v1",
      auth: auth.login({
        path: "/auth/login",
        credentials: { email: env("ADMIN_EMAIL"), password: env.secret("ADMIN_PASSWORD") },
      }),
      errors: errorAdapters.drf,
      response: { unwrap: "data", keys: "camel" },
      requestKeys: "snake",
    },
  },
});

describe("platform options in the config", () => {
  it("reports missing credentials at startup, with their config path", () => {
    const error = (() => {
      try {
        resolveConfig(config, { env: { ADMIN_EMAIL: DEMO_USERS.admin.email } });
      } catch (e) {
        return e as ConfigError;
      }
    })();
    expect(error).toBeInstanceOf(ConfigError);
    expect(error?.issues).toEqual([
      {
        path: "platforms.admin.auth.credentials.password",
        message: "environment variable ADMIN_PASSWORD is not set",
      },
    ]);
  });

  it("validates option shapes", () => {
    const bad = defineConfig({
      platforms: {
        admin: {
          baseUrl: "http://store.test",
          auth: {} as never,
          errors: "drf" as never,
          requestKeys: "kebab" as KeyCase,
        },
      },
    });
    expect(() => resolveConfig(bad, { env: {} })).toThrow(
      /auth: must be an auth strategy[\s\S]*errors: must be an error adapter[\s\S]*requestKeys: must be one of/,
    );
  });

  it("uses the platform's auth, errors and shaping unless the client overrides them", async () => {
    const resolved = resolveConfig(config, {
      env: { ADMIN_EMAIL: DEMO_USERS.admin.email, ADMIN_PASSWORD: DEMO_USERS.admin.password },
    });
    const app = createApp();
    const client = new HttpClient({
      platform: resolved.platforms.admin,
      transport: fetchTransport({ fetch: (request) => Promise.resolve(app.fetch(request)) }),
      redactor: resolved.redactor,
    });

    const created = await client.post<{ imageUrl: null }>(
      "/categories",
      { name: "Config Lamps", imageUrl: null },
      { expect: 201 },
    );
    expect(created.body).toMatchObject({ name: "Config Lamps", imageUrl: null });

    const invalid = await client.post("/categories", { name: "" });
    expect(invalid.error).toMatchObject({
      adapter: "drf",
      fields: [{ path: "name", kind: "blank" }],
    });

    const anonymous = await client.withAuth(null).get("/categories");
    expect(anonymous.status).toBe(401);

    // The login password from the env is masked in errors.
    const error = await rejection<Error>(
      client.post("/categories", { name: DEMO_USERS.admin.password }, { expect: 400 }),
    );
    expect(error.message).not.toContain(DEMO_USERS.admin.password);
  });

  it("resolves env() credentials lazily when a strategy is used without resolveConfig", async () => {
    const strategy = auth.bearer(env.secret("SPECTARUM_TEST_UNSET_TOKEN"));
    const client = new HttpClient({
      platform: { name: "x", baseUrl: "http://x.test", prefix: "", headers: {}, timeoutMs: 100 },
      auth: strategy,
      transport: { send: async () => ({ status: 200, headers: {}, body: "" }) },
    });
    await expect(client.get("/")).rejects.toThrow(/SPECTARUM_TEST_UNSET_TOKEN is not set/);
  });
});
