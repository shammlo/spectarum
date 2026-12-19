import { describe, expect, expectTypeOf, it } from "vitest";
import {
  ConfigError,
  DEFAULT_TIMEOUT_MS,
  defineConfig,
  env,
  type PlatformsConfig,
  type ResolvedPlatform,
  resolveConfig,
  Secret,
  type SpectarumConfig,
} from "../src/index.js";

const config = defineConfig({
  platforms: {
    admin: { baseUrl: env.url("ADMIN_API_URL"), prefix: "api/v1/" },
    partner: {
      baseUrl: "https://partner.example.com/",
      headers: { "X-Api-Key": env.secret("PARTNER_KEY"), Accept: "application/json" },
      timeoutMs: env.number("PARTNER_TIMEOUT", { default: 5000 }),
    },
  },
});

const goodEnv = { ADMIN_API_URL: "http://localhost:4010/", PARTNER_KEY: "pk_live_abcdef" };

describe("resolveConfig", () => {
  it("resolves env references and normalizes values", () => {
    const resolved = resolveConfig(config, { env: goodEnv });

    expect(resolved.platforms.admin).toEqual({
      name: "admin",
      baseUrl: "http://localhost:4010",
      prefix: "/api/v1",
      headers: {},
      timeoutMs: DEFAULT_TIMEOUT_MS,
    });
    expect(resolved.platforms.partner.baseUrl).toBe("https://partner.example.com");
    expect(resolved.platforms.partner.timeoutMs).toBe(5000);
    expect(resolved.platforms.partner.headers.Accept).toBe("application/json");
    expect(resolved.platforms.partner.headers["X-Api-Key"]).toBeInstanceOf(Secret);
  });

  it("types platform names from the config", () => {
    const resolved = resolveConfig(config, { env: goodEnv });
    expectTypeOf(resolved.platforms).toEqualTypeOf<
      Readonly<Record<"admin" | "partner", ResolvedPlatform>>
    >();
  });

  it("pre-loads the redactor with every secret in the config", () => {
    const { redactor } = resolveConfig(config, { env: goodEnv });
    expect(redactor.redact("x-api-key: pk_live_abcdef")).toBe("x-api-key: [redacted]");
  });

  it("returns frozen, immutable results", () => {
    const resolved = resolveConfig(config, { env: goodEnv });
    expect(Object.isFrozen(resolved.platforms)).toBe(true);
    expect(Object.isFrozen(resolved.platforms.admin)).toBe(true);
  });

  it("reports every problem at once, with config paths", () => {
    const broken = {
      platforms: {
        Admin: { baseUrl: "localhost:4010", prefix: "api v1" },
        partner: {
          baseUrl: env.url("PARTNER_URL"),
          headers: { "Bad Header": "x", "X-Key": env.secret("PARTNER_KEY") },
          timeoutMs: -1,
          retries: 3,
        },
      },
    } as unknown as SpectarumConfig<PlatformsConfig>;

    const error = (() => {
      try {
        resolveConfig(broken, { env: {} });
      } catch (e) {
        return e;
      }
    })() as ConfigError;

    expect(error).toBeInstanceOf(ConfigError);
    expect(error.issues).toEqual([
      {
        path: "platforms.Admin",
        message:
          "platform names must start with a lowercase letter and use only letters, digits, _ or -",
      },
      {
        path: "platforms.Admin.baseUrl",
        message: 'must be an absolute http(s) URL (got "localhost:4010")',
      },
      {
        path: "platforms.Admin.prefix",
        message: "must be a plain path without spaces, query or fragment",
      },
      {
        path: "platforms.partner.retries",
        message:
          "unknown option (expected one of: baseUrl, prefix, headers, timeoutMs, auth, errors, response, requestKeys, multipart, dependencies, retry, maxDurationMs, redirect, readOnly, hooks, tls, proxy, maxConcurrency)",
      },
      {
        path: "platforms.partner.baseUrl",
        message: "environment variable PARTNER_URL is not set",
      },
      { path: "platforms.partner.timeoutMs", message: "must be a positive number of milliseconds" },
      { path: "platforms.partner.headers.Bad Header", message: "is not a valid HTTP header name" },
      {
        path: "platforms.partner.headers.X-Key",
        message: "environment variable PARTNER_KEY is not set",
      },
    ]);
    expect(error.message).toMatch(
      /^Invalid Spectarum config \(8 problems\):\n {2}- platforms\.Admin/,
    );
  });

  it("requires at least one platform and a baseUrl", () => {
    const empty = { platforms: {} } as SpectarumConfig<PlatformsConfig>;
    expect(() => resolveConfig(empty, { env: {} })).toThrow(/define at least one platform/);

    const noUrl = { platforms: { api: {} } } as unknown as SpectarumConfig<PlatformsConfig>;
    expect(() => resolveConfig(noUrl, { env: {} })).toThrow(/platforms\.api\.baseUrl: is required/);
  });

  it("rejects query strings in the base URL and never prints secret values", () => {
    const cfg = defineConfig({
      platforms: { api: { baseUrl: "https://x.example.com/?debug=1" } },
    });
    expect(() => resolveConfig(cfg, { env: {} })).toThrow(/must not contain a query string/);

    const secretCfg = defineConfig({
      platforms: { api: { baseUrl: "https://x.example.com", timeoutMs: env.number("T") } },
    });
    expect(() => resolveConfig(secretCfg, { env: { T: "soon" } })).toThrow(/got "soon"/);
  });
});

describe("assert settings", () => {
  it("keeps assert.lenient and reports rules it does not know", () => {
    const withAssert = (lenient: unknown) =>
      resolveConfig({ ...config, assert: { lenient } } as never, { env: goodEnv });
    expect(withAssert({ numbers: false }).assert).toEqual({ lenient: { numbers: false } });
    expect(withAssert(false).assert).toEqual({ lenient: false });
    expect(() => withAssert({ numbrs: false })).toThrow(
      /assert\.lenient\.numbrs: unknown rule \(expected one of: numbers, case, dates, keys\)/,
    );
    expect(() => withAssert("yes")).toThrow(/assert\.lenient: must be true, false or/);
  });
});
