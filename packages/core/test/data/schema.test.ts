import { describe, expect, it } from "vitest";
import { z } from "zod";
import { defineResource, SchemaReadError } from "../../src/index.js";
import { bodyKeysOf, createFieldsOf, fieldsOf, jsonSchemaOf } from "../../src/internal.js";

const Category = z.object({ id: z.number(), name: z.string() });
const ProductCreate = z.object({
  name: z.string().min(2).max(150).meta({ faker: "commerce.productName" }),
  sku: z
    .string()
    .regex(/^[A-Z0-9-]{3,32}$/)
    .meta({ unique: "sku" }),
  price: z.number().min(0),
  status: z.enum(["draft", "published"]).optional(),
  note: z.string().nullable(),
  currency: z.string().meta({ static: "EUR" }),
  photo: z.string().meta({ "x-spectarum-file": "image" }),
  categoryId: z.number(),
});

const products = defineResource({
  platform: "admin",
  path: "/products",
  list: true,
  retrieve: { response: Category },
  create: { body: ProductCreate },
  update: true,
  patch: true,
  delete: true,
});

describe("reading schemas as JSON Schema", () => {
  it("reads each field with whether it is required, nullable, and its hints", () => {
    const fields = createFieldsOf(products, "products");
    expect(fields.map((f) => [f.name, f.required, f.nullable])).toEqual([
      ["name", true, false],
      ["sku", true, false],
      ["price", true, false],
      ["status", false, false],
      ["note", true, true],
      ["currency", true, false],
      ["photo", true, false],
      ["categoryId", true, false],
    ]);
    const byName = Object.fromEntries(fields.map((f) => [f.name, f]));
    expect(byName.name?.hints).toEqual({ faker: "commerce.productName" });
    expect(byName.name?.schema).toMatchObject({ type: "string", minLength: 2, maxLength: 150 });
    expect(byName.sku?.hints).toEqual({ unique: "sku" });
    expect(byName.status?.schema).toMatchObject({ enum: ["draft", "published"] });
    expect(byName.note?.schema).toMatchObject({ type: "string" });
    expect(byName.currency?.hints).toEqual({ static: "EUR" });
    expect(byName.photo?.hints).toEqual({ file: "image" });
  });

  it("follows references and unwraps nullable unions", () => {
    const fields = fieldsOf({
      type: "object",
      $defs: { Money: { type: "number", minimum: 0 } },
      properties: {
        price: { $ref: "#/$defs/Money" },
        discount: { anyOf: [{ $ref: "#/$defs/Money" }, { type: "null" }] },
        code: { type: ["string", "null"], maxLength: 8 },
      },
      required: ["price"],
    });
    expect(fields).toEqual([
      {
        name: "price",
        required: true,
        nullable: false,
        schema: { type: "number", minimum: 0 },
        hints: {},
      },
      {
        name: "discount",
        required: false,
        nullable: true,
        schema: { type: "number", minimum: 0 },
        hints: {},
      },
      {
        name: "code",
        required: false,
        nullable: true,
        schema: { type: "string", maxLength: 8 },
        hints: {},
      },
    ]);
  });

  it("says what to do when there is nothing to read", () => {
    const bare = defineResource({ platform: "admin", path: "/tags", create: true });
    expect(() => createFieldsOf(bare, "tags")).toThrow(
      new SchemaReadError(
        "tags has no `create: { body }` to generate data from. Add one, or give it a `sample`.",
      ),
    );
    const opaque = defineResource({
      platform: "admin",
      path: "/tags",
      create: {
        body: {
          "~standard": { version: 1, vendor: "acme", validate: (v: unknown) => ({ value: v }) },
        },
      },
    });
    expect(jsonSchemaOf(opaque.operations.create?.body)).toBeUndefined();
    expect(() => createFieldsOf(opaque, "tags")).toThrow(/\(acme\) cannot be read as JSON Schema/);
    expect(() => fieldsOf({ type: "string" }, "The body")).toThrow(
      "The body is not an object schema, so it has no fields to fill.",
    );
  });
});

describe("bodyKeysOf", () => {
  it("is the fields of a closed object, and undefined when a body takes any field", () => {
    const keys = (schema: unknown) => {
      const found = bodyKeysOf(schema);
      return found && [...found];
    };
    expect(keys(z.object({ name: z.string(), roleId: z.int() }))).toEqual(["name", "roleId"]);
    expect(keys(z.strictObject({ name: z.string() }))).toEqual(["name"]);
    expect(keys(z.looseObject({ name: z.string() }))).toBeUndefined();
    expect(
      keys(z.union([z.object({ a: z.string() }), z.object({ b: z.string() })])),
    ).toBeUndefined();
    // JSON Schema cannot describe a Date: unreadable, not an error.
    expect(keys(z.object({ name: z.string(), joined: z.date() }))).toBeUndefined();
  });
});
