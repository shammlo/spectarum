import { describe, expect, expectTypeOf, it } from "vitest";
import { type EnvRef, env, Secret } from "../src/index.js";
import { isEnvRef, resolveEnvRef } from "../src/internal.js";

describe("env references", () => {
  it("are lazy, frozen references with typed results", () => {
    const ref = env("API_URL");
    expect(isEnvRef(ref)).toBe(true);
    expect(Object.isFrozen(ref)).toBe(true);
    expectTypeOf(ref).toEqualTypeOf<EnvRef<string>>();
    expectTypeOf(env.secret("X")).toEqualTypeOf<EnvRef<Secret>>();
    expectTypeOf(env.number("X")).toEqualTypeOf<EnvRef<number>>();
    expectTypeOf(env.optional("X")).toEqualTypeOf<EnvRef<string | undefined>>();
  });

  it("rejects invalid variable names at definition time", () => {
    expect(() => env("not valid")).toThrow(/Invalid environment variable name/);
  });

  it("resolves strings, numbers, booleans and urls", () => {
    const source = { S: "hi", N: " 42 ", B: "Yes", U: "https://api.example.com/v1/" };
    expect(resolveEnvRef(env("S"), source)).toEqual({ ok: true, value: "hi" });
    expect(resolveEnvRef(env.number("N"), source)).toEqual({ ok: true, value: 42 });
    expect(resolveEnvRef(env.boolean("B"), source)).toEqual({ ok: true, value: true });
    expect(resolveEnvRef(env.url("U"), source)).toEqual({
      ok: true,
      value: "https://api.example.com/v1",
    });
  });

  it("wraps secrets so they cannot be printed", () => {
    const result = resolveEnvRef(env.secret("PASSWORD"), { PASSWORD: "hunter22" });
    expect(result.ok).toBe(true);
    const value = (result as { value: Secret }).value;
    expect(value).toBeInstanceOf(Secret);
    expect(String(value)).toBe("[redacted]");
    expect(value.reveal()).toBe("hunter22");
  });

  it("treats empty and missing variables alike, honoring defaults and optional", () => {
    expect(resolveEnvRef(env("MISSING"), { MISSING: "" })).toEqual({
      ok: false,
      message: "environment variable MISSING is not set",
    });
    expect(resolveEnvRef(env("MISSING", { default: "fallback" }), {})).toEqual({
      ok: true,
      value: "fallback",
    });
    expect(resolveEnvRef(env.optional("MISSING"), {})).toEqual({ ok: true, value: undefined });
  });

  it("explains malformed values without echoing secrets", () => {
    expect(resolveEnvRef(env.number("PORT"), { PORT: "eighty" })).toEqual({
      ok: false,
      message: 'environment variable PORT must be a number: not a number (got "eighty")',
    });
    const bad = resolveEnvRef(env.url("API"), { API: "ftp://files" });
    expect(bad.ok).toBe(false);
    expect((bad as { message: string }).message).toMatch(/unsupported protocol "ftp:"/);
  });
});
