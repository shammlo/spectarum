import { describe, expect, it } from "vitest";
import { createAssert, type Leniency } from "../../src/index.js";
import type { CaseContext } from "../../src/plan/plan.js";
import { sameValue } from "../../src/plan/shared.js";

const contextWith = (lenient?: Leniency) =>
  ({ assert: createAssert(lenient === undefined ? {} : { lenient }) }) as CaseContext;

describe("the generated read-back", () => {
  it("lets numbers and dates differ in notation only, unless the config says otherwise", () => {
    const context = contextWith();
    const stored = { price: "10.50", at: "2026-01-02T03:04:05.000Z", status: "DRAFT" };
    const check = (sent: object) =>
      context.assert.matches(stored, sent, undefined, sameValue(context));
    check({ price: 10.5, at: "2026-01-02T03:04:05Z" });
    expect(() => check({ status: "draft" })).toThrow(/status/);
    // The user's own assertions stay exact.
    expect(() => context.assert.matches(stored, { price: 10.5 })).toThrow(/price/);
  });

  it("follows the config's assert.lenient when it is set", () => {
    expect(sameValue(contextWith(false))).toEqual({ lenient: false });
    expect(sameValue(contextWith({ case: true }))).toEqual({ lenient: { case: true } });
    expect(sameValue(contextWith())).toEqual({ lenient: { numbers: true, dates: true } });
  });
});
