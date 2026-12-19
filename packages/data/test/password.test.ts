import { defineResource, negativeCases } from "@spectarum/core";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { generate, password } from "../src/index.js";

/** The API's own check, as a backend would write it. */
const strong = (value: string) =>
  value.length >= 14 &&
  value.length <= 40 &&
  (value.match(/[A-Z]/g) ?? []).length >= 2 &&
  /[a-z]/.test(value) &&
  (value.match(/\d/g) ?? []).length >= 3 &&
  /[!?]/.test(value) &&
  /^[A-Za-z\d!?]+$/.test(value);

const rules = password().length(14, 40).uppercase(2).lowercase().digits(3).symbols(1, "!?");
const Body = z.object({ email: z.email(), password: z.string().meta(rules) });

describe("password()", () => {
  it("is the hint itself: only `password` is kept by meta and spread", () => {
    expect({ ...rules }).toEqual({
      password: {
        minLength: 14,
        maxLength: 40,
        uppercase: 2,
        lowercase: 1,
        digits: 3,
        symbols: 1,
        symbolSet: "!?",
      },
    });
    // Each call returns new rules; the one it started from is unchanged.
    expect(password().digits(20).password).toEqual({ digits: 20 });
    expect({ ...password().uppercase() }).toEqual({ password: { uppercase: 1 } });
  });

  it("generates passwords that meet every rule, the same for the same seed", () => {
    for (const seed of [1, 2, 3, "a", "b", "c", 99]) {
      const { password: value } = generate(Body, { seed }) as { password: string };
      expect(strong(value), value).toBe(true);
      expect(generate(Body, { seed })).toEqual(generate(Body, { seed }));
    }
    const twenty = generate(z.object({ pin: z.string().meta(password().digits(20)) }), { seed: 1 });
    expect((twenty as { pin: string }).pin.match(/\d/g)?.length).toBeGreaterThanOrEqual(20);
  });

  it("refuses rules that need more characters than the maximum length", () => {
    const tight = password().length(4, 6).digits(5).symbols(3);
    expect(() => generate(z.object({ pin: z.string().meta(tight) }), { seed: 1 })).toThrow(
      "pin: password rules need 8 characters, but maxLength is 6.",
    );
  });

  it("gives each rule a case that breaks it and keeps the others", () => {
    const users = defineResource({ platform: "admin", path: "/users", create: { body: Body } });
    const cases = negativeCases(users).filter((c) => c.title.includes("password"));
    expect(cases.map((c) => c.title)).toEqual([
      "rejects missing password",
      "rejects password of 13 characters",
      "rejects password of 41 characters",
      "rejects password without an uppercase letter",
      "rejects password without a lowercase letter",
      "rejects password without a digit",
      "rejects password without a symbol",
    ]);
    for (const c of cases.slice(1)) {
      const value = (c.data as { password: string }).password;
      expect(strong(value), `${c.title}: ${value}`).toBe(false);
      expect(c.expect.errors).toEqual({ password: {} });
    }
    const symbolless = (cases[cases.length - 1]?.data as { password?: string } | undefined)
      ?.password;
    expect(symbolless).toMatch(/^(?=(?:.*[A-Z]){2})(?=.*[a-z])(?=(?:.*\d){3})[A-Za-z\d]{14}$/);
  });
});
