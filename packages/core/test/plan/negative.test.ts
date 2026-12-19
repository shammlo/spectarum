import { describe, expect, it } from "vitest";
import { z } from "zod";
import { defineAction, defineResource, negativeCases } from "../../src/index.js";

const resource = (create: z.ZodType) =>
  defineResource({ platform: "admin", path: "/products", create: { body: create } });
const titles = (create: z.ZodType, options?: Parameters<typeof negativeCases>[1]) =>
  negativeCases(resource(create), options).map((c) => c.title);

describe("negativeCases", () => {
  it("makes one case per constraint", () => {
    const cases = negativeCases(
      resource(
        z.object({
          name: z.string().min(2).max(150),
          code: z.string().min(1),
          sku: z.string().regex(/^[A-Z0-9][A-Z0-9-]{2,31}$/),
          email: z.email().optional(),
          price: z.number().min(0).max(10_000),
          rate: z.number().gt(0).lt(1),
          cents: z.number().multipleOf(0.25).min(1),
          stock: z.int().min(0).optional(),
          quantity: z.int(),
          status: z.enum(["draft", "published"]).optional(),
          level: z.union([z.literal(1), z.literal(2)]).optional(),
          note: z.string().nullable().optional(),
        }),
      ),
    );
    expect(cases.map((c) => [c.title, c.expect.errors])).toEqual([
      ["rejects missing name", { name: "required" }],
      ["rejects name of 1 character", { name: "too_short" }],
      ["rejects name of 151 characters", { name: "too_long" }],
      ["rejects missing code", { code: "required" }],
      ["rejects blank code", { code: {} }],
      ["rejects missing sku", { sku: "required" }],
      ['rejects sku of "!!!"', { sku: {} }],
      ['rejects email of "not-an-email"', { email: {} }],
      ["rejects missing price", { price: "required" }],
      ["rejects price of -1", { price: "too_small" }],
      ["rejects price of 10001", { price: "too_large" }],
      ["rejects missing rate", { rate: "required" }],
      ["rejects rate of 0", { rate: "too_small" }],
      ["rejects rate of 1", { rate: "too_large" }],
      ["rejects missing cents", { cents: "required" }],
      ["rejects cents of 0.75", { cents: "too_small" }],
      ["rejects stock of -1", { stock: "too_small" }],
      ["rejects missing quantity", { quantity: "required" }],
      ['rejects status of "not-a-status"', { status: "invalid_choice" }],
    ]);
  });

  it("covers only the fields asked for, or all but some", () => {
    const schema = z.object({ name: z.string().max(5), price: z.number().min(0), sku: z.string() });
    expect(titles(schema, { fields: ["price"] })).toEqual([
      "rejects missing price",
      "rejects price of -1",
    ]);
    expect(titles(schema, { except: ["name", "price"] })).toEqual(["rejects missing sku"]);
    expect(() => titles(schema, { fields: ["nmae"] })).toThrow(
      'negativeCases(products): the create body of products has no field "nmae" (it has: name, price, sku).',
    );
  });

  it("adds a shared expectation to every case", () => {
    const [first] = negativeCases(resource(z.object({ name: z.string() })), {
      expect: { status: 422 },
    });
    expect(first?.expect).toEqual({ status: 422, errors: { name: "required" } });
  });

  it("only checks that a file is there", () => {
    expect(
      titles(z.object({ photo: z.string().max(3).meta({ file: "image" }), manual: z.file() })),
    ).toEqual(["rejects missing photo", "rejects missing manual"]);
  });

  it("reads update's, patch's or an action's body", () => {
    const schema = z.object({ name: z.string().max(5), note: z.string().optional() });
    const staff = defineResource({
      platform: "admin",
      path: "/staff",
      create: { body: z.object({ email: z.email() }) },
      patch: { body: schema },
    });
    expect(negativeCases(staff, { operation: "patch" }).map((c) => c.title)).toEqual([
      "rejects name of 6 characters",
    ]);
    const rename = defineAction(staff, "rename", { endpoint: "POST /:id/rename", body: schema });
    expect(negativeCases(rename).map((c) => c.title)).toEqual([
      "rejects missing name",
      "rejects name of 6 characters",
    ]);
  });

  it("says why there is nothing to derive from", () => {
    const tags = defineResource({ platform: "admin", path: "/tags", create: true });
    expect(() => negativeCases(tags)).toThrow(
      "negativeCases(tags): it has no `create: { body }` to read the rules from.",
    );
    expect(() => negativeCases(tags, { operation: "update" })).toThrow(
      "negativeCases(tags): it has no `update: { body }` to read the rules from.",
    );
  });

  it("reaches into nested objects, one field at a time", () => {
    const address = z.object({
      line1: z.string().min(1).max(200),
      postalCode: z.string().regex(/^[0-9]{5}$/),
      country: z.enum(["IQ", "DE"]).optional(),
    });
    const cases = negativeCases(
      resource(z.object({ name: z.string(), shipping: address.optional(), billing: address })),
    );
    expect(cases.map((c) => [c.title, c.expect.errors])).toEqual([
      ["rejects missing name", { name: "required" }],
      ["rejects missing shipping.line1", { "shipping.line1": "required" }],
      ["rejects blank shipping.line1", { "shipping.line1": {} }],
      ["rejects shipping.line1 of 201 characters", { "shipping.line1": "too_long" }],
      ["rejects missing shipping.postalCode", { "shipping.postalCode": "required" }],
      ['rejects shipping.postalCode of "!!!"', { "shipping.postalCode": {} }],
      ['rejects shipping.country of "not-a-country"', { "shipping.country": "invalid_choice" }],
      ["rejects missing billing", { billing: "required" }],
      ["rejects missing billing.line1", { "billing.line1": "required" }],
      ["rejects blank billing.line1", { "billing.line1": {} }],
      ["rejects billing.line1 of 201 characters", { "billing.line1": "too_long" }],
      ["rejects missing billing.postalCode", { "billing.postalCode": "required" }],
      ['rejects billing.postalCode of "!!!"', { "billing.postalCode": {} }],
      ['rejects billing.country of "not-a-country"', { "billing.country": "invalid_choice" }],
    ]);
    expect(cases.find((c) => c.title === "rejects missing billing.line1")?.without).toEqual([
      "billing.line1",
    ]);
    expect(cases.find((c) => c.title === "rejects blank billing.line1")?.data).toEqual({
      "billing.line1": "",
    });
  });

  it("narrows nested fields by path, an object's name covering its fields", () => {
    const body = z.object({
      name: z.string(),
      address: z.object({ city: z.string().max(5), zip: z.string().max(5) }),
    });
    expect(titles(body, { fields: ["address.city"] })).toEqual([
      "rejects missing address.city",
      "rejects address.city of 6 characters",
    ]);
    expect(titles(body, { except: ["address"] })).toEqual(["rejects missing name"]);
    expect(() => titles(body, { except: ["address.street"] })).toThrow(
      'has no field "address.street"',
    );
  });

  it("picks a UUID for an unknown reference the schema says is one", () => {
    const roles = defineResource({ platform: "admin", path: "/roles", create: true });
    const staff = defineResource({
      platform: "admin",
      path: "/staff",
      create: { body: z.object({ roleId: z.uuid(), teamId: z.int() }) },
      dependsOn: { roleId: roles, teamId: roles },
    });
    expect(
      negativeCases(staff)
        .filter((c) => c.title.startsWith("rejects unknown"))
        .map((c) => c.data),
    ).toEqual([{ roleId: "00000000-0000-4000-8000-000000000000" }, { teamId: 2_147_483_647 }]);
  });
});

describe("fields required together", () => {
  it("sends each field without its partner, on create but not on patch", () => {
    const Place = z.object({
      name: z.string(),
      latitude: z.number().optional().meta({ requiredWith: "longitude" }),
      longitude: z
        .number()
        .optional()
        .meta({ requiredWith: ["latitude"] }),
      address: z.object({
        city: z.string().optional().meta({ requiredWith: "zip" }),
        zip: z.string().optional(),
      }),
    });
    const places = defineResource({
      platform: "admin",
      path: "/places",
      create: { body: Place, negative: { duplicates: false } },
      patch: { body: Place.partial() },
    });
    const together = negativeCases(places).filter((c) => c.title.includes(" without "));
    expect(together.map((c) => [c.title, c.without, c.expect])).toEqual([
      ["rejects latitude without longitude", ["longitude"], {}],
      ["rejects longitude without latitude", ["latitude"], {}],
      ["rejects address.city without address.zip", ["address.zip"], {}],
    ]);
    const patched = negativeCases(places, { operation: "patch" });
    expect(patched.some((c) => c.title.includes(" without "))).toBe(false);
  });
});

describe("union bodies", () => {
  const Shipment = z.discriminatedUnion("kind", [
    z.object({
      kind: z.literal("pickup"),
      note: z.string().max(10),
      branchId: z.number(),
    }),
    z.object({
      kind: z.literal("delivery"),
      note: z.string().max(10),
      address: z.string().min(3),
    }),
  ]);
  const shipments = defineResource({
    platform: "admin",
    path: "/shipments",
    create: { body: Shipment },
  });

  it("makes shared fields' cases once and each branch's with its discriminator", () => {
    const cases = negativeCases(shipments);
    expect(cases.map((c) => [c.title, c.data])).toEqual([
      ["rejects missing kind", undefined],
      ['rejects kind of "not-a-kind"', { kind: "not-a-kind" }],
      ["rejects missing note", undefined],
      ["rejects note of 11 characters", { note: "x".repeat(11) }],
      ["rejects missing branchId when kind is pickup", { kind: "pickup" }],
      ["rejects missing address when kind is delivery", { kind: "delivery" }],
      [
        "rejects address of 2 characters when kind is delivery",
        { kind: "delivery", address: "xx" },
      ],
    ]);
    expect(cases.find((c) => c.title.startsWith("rejects missing address"))?.without).toEqual([
      "address",
    ]);
  });

  it("reads a union with no common discriminator as no union", () => {
    const Loose = z.union([z.object({ a: z.string() }), z.object({ b: z.string() })]);
    const loose = defineResource({ platform: "admin", path: "/x", create: { body: Loose } });
    expect(() => negativeCases(loose)).toThrow(/not an object schema/);
  });
});
