import { defineResource, negativeCases } from "@spectarum/core";
import { createRunContext } from "@spectarum/core/internal";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { generate, phone } from "../src/index.js";

const mobile = phone().prefix("7").length(10).unique();
const Body = z.object({
  phoneNumber: z
    .string()
    .regex(/^\d{4,15}$/)
    .meta(mobile),
});

describe("phone()", () => {
  it("is the hint itself: only `phone` is kept by meta and spread", () => {
    expect({ ...mobile }).toEqual({ phone: { prefix: "7", length: 10, unique: true } });
  });

  it("makes the prefix and digits up to the length, the same for the same seed", () => {
    const plain = z.object({ phone: z.string().meta(phone().prefix("07").length(11)) });
    for (const seed of [1, 2, "a"]) {
      const { phone: value } = generate(plain, { seed }) as { phone: string };
      expect(value).toMatch(/^07\d{9}$/);
      expect(generate(plain, { seed })).toEqual(generate(plain, { seed }));
    }
    expect(
      (generate(z.object({ p: z.string().meta(phone()) }), { seed: 1 }) as { p: string }).p,
    ).toMatch(/^\d{10}$/);
  });

  it("makes unique numbers across workers and tests in a run", () => {
    const made = new Set<string>();
    for (const workerIndex of [0, 1, 11]) {
      const run = createRunContext({ runId: "run1", workerIndex });
      for (let i = 0; i < 50; i++) {
        const { phoneNumber } = generate(Body, { seed: 1, unique: run.unique }) as {
          phoneNumber: string;
        };
        expect(phoneNumber).toMatch(/^7\d{9}$/);
        made.add(phoneNumber);
      }
    }
    expect(made.size).toBe(150);
  });

  it("gets a duplicate case like any unique field, and its invalid cases from the schema", () => {
    const users = defineResource({ platform: "api", path: "/users", create: { body: Body } });
    expect(negativeCases(users).map((c) => c.title)).toContain("rejects duplicate phoneNumber");
  });

  it("names a shape that cannot fit", () => {
    const short = z.object({ p: z.string().meta(phone().prefix("7").length(5).unique()) });
    expect(() => generate(short, { seed: 1 })).toThrow(
      'p: phone() of length 5 leaves 4 digits after "7"; a unique number needs at least 6.',
    );
    const strict = z.object({
      p: z
        .string()
        .regex(/^9\d{9}$/)
        .meta(phone().prefix("7")),
    });
    expect(() => generate(strict, { seed: 1 })).toThrow(
      /p: phone\(\) made "7\d{9}", which does not fit/,
    );
  });
});
