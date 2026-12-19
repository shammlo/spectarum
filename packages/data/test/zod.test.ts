import { faker } from "@faker-js/faker";
import { describe, expect, expectTypeOf, it } from "vitest";
import { z } from "zod";
import { generate, password, phone } from "../src/index.js";
import { type FakerPath, zod } from "../src/zod/index.js";

const json = (schema: z.ZodType) =>
  z.toJSONSchema(schema, { io: "input" }) as Record<string, unknown>;

describe("zod from @spectarum/data/zod", () => {
  it("puts the hints in meta and gives Zod the rest", () => {
    const name = zod.string({ faker: "person.lastName", error: "needs text" }).min(1).max(100);
    expect(json(name)).toEqual({
      $schema: expect.any(String),
      type: "string",
      minLength: 1,
      maxLength: 100,
      faker: "person.lastName",
    });
    // Zod's own option still works: its message is the one reported.
    expect(name.safeParse(5).error?.issues[0]?.message).toBe("needs text");
    expect(zod.string("plain message").safeParse(5).error?.issues[0]?.message).toBe(
      "plain message",
    );
  });

  it("returns plain Zod schemas, with no meta when no hint is given", () => {
    expect(zod.string()).toBeInstanceOf(z.ZodString);
    expect(zod.email({ unique: "email" })).toBeInstanceOf(z.ZodEmail);
    expect(zod.string().meta()).toBeUndefined();
    expect(zod.string({ error: "x" }).meta()).toBeUndefined();
    expect(zod.object).toBe(z.object);
    expect(zod.enum).toBe(z.enum);
  });

  it("carries every kind of hint", () => {
    expect(
      zod
        .string({ unique: { scope: "countryCode", label: "phone" }, requiredWith: "countryCode" })
        .meta(),
    ).toEqual({
      unique: { scope: "countryCode", label: "phone" },
      requiredWith: "countryCode",
    });
    expect(zod.string({ static: "IQD" }).meta()).toEqual({ static: "IQD" });
    expect(zod.boolean({ static: false }).meta()).toEqual({ static: false });
    expect(zod.string({ password: { minLength: 8 } }).meta()).toEqual({
      password: { minLength: 8 },
    });
    expect(zod.string({ password: true }).meta()).toEqual({ password: true });
    expect(zod.string({ phone: { prefix: "7", length: 10 } }).meta()).toEqual({
      phone: { prefix: "7", length: 10 },
    });
    expect(zod.number({ faker: "number.int" }).meta()).toEqual({ faker: "number.int" });
    expect(zod.array(zod.enum(["a", "b"]), { uniqueItems: true }).meta()).toEqual({
      uniqueItems: true,
    });
  });

  it("takes the password() and phone() builders as the hint", () => {
    const secret = zod.string({ password: password().length(8, 72).digits() });
    const mobile = zod.string({
      phone: phone().prefix("7").unique("phone"),
      requiredWith: "countryCode",
    });
    expect(secret.meta()).toEqual({ password: { minLength: 8, maxLength: 72, digits: 1 } });
    expect(mobile.meta()).toEqual({
      phone: { prefix: "7", unique: "phone" },
      requiredWith: "countryCode",
    });
  });

  it("fills nested objects, arrays and optional fields from their hints", () => {
    const Body = zod.object({
      lastName: zod.string({ faker: "person.lastName" }).max(100),
      currency: zod.string({ static: "IQD" }),
      nickname: zod.string({ static: "Sam" }).optional(),
      tags: z
        .array(zod.string({ static: "tag" }))
        .min(1)
        .max(1),
      address: zod.object({ city: zod.string({ static: "Erbil" }) }),
    });
    const value = generate(Body, { seed: 1, faker }) as zod.infer<typeof Body>;
    expect(value).toMatchObject({ currency: "IQD", tags: ["tag"], address: { city: "Erbil" } });
    expect(value.lastName).toMatch(/^\S/);
    expect(Body.safeParse(value).success).toBe(true);
  });

  it("types the hints and keeps Zod's types", () => {
    const Body = zod.object({
      name: zod.string({ faker: "person.firstName" }),
      age: zod.int().optional(),
    });
    expectTypeOf<zod.infer<typeof Body>>().toEqualTypeOf<{
      name: string;
      age?: number | undefined;
    }>();
    expectTypeOf<"person.lastName">().toExtend<FakerPath>();
    expectTypeOf<"lastName">().not.toExtend<FakerPath>();
    expectTypeOf<"helpers.arrayElement">().not.toExtend<FakerPath>();
    expectTypeOf<"definitions.person">().not.toExtend<FakerPath>();
    // @ts-expect-error: no module, only the generator's name
    zod.string({ faker: "lastName" });
    // @ts-expect-error: not a hint Spectarum knows
    zod.string({ fakr: "person.lastName" });
    // @ts-expect-error: uniqueItems is for arrays
    zod.string({ uniqueItems: true });
  });

  it("types static as the field's value", () => {
    zod.string({ static: "IQD" });
    zod.number({ static: 5 });
    zod.boolean({ static: false });
    zod.string({ static: null }).nullable();
    zod.array(zod.enum(["a", "b"]), { static: ["a"] });
    // @ts-expect-error: a string for a number
    zod.number({ static: "IQD" });
    // @ts-expect-error: a number for a string
    zod.string({ static: 5 });
    // @ts-expect-error: not one of the enum's values
    zod.array(zod.enum(["a", "b"]), { static: ["c"] });
  });
});
