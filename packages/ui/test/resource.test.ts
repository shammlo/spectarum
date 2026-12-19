import { defineAction, defineResource } from "@spectarum/core";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { formCases, formSpec, number, select, text, textarea } from "../src/index.js";

const categories = defineResource({
  platform: "admin",
  path: "/categories",
  list: true,
  retrieve: true,
  create: { body: z.object({ name: z.string() }) },
  update: true,
  patch: true,
  delete: true,
});

const products = defineResource({
  platform: "admin",
  path: "/products",
  list: true,
  retrieve: true,
  create: {
    body: z.object({
      name: z.string().min(1).max(150),
      sku: z.string().regex(/^[A-Z0-9][A-Z0-9-]{2,31}$/),
      price: z.number().min(0),
      stock: z.int().min(0).optional(),
      notes: z.string().max(500).nullable(),
      categoryId: z.int(),
    }),
  },
  update: true,
  patch: true,
  delete: true,
  dependsOn: { categoryId: categories },
});

describe("a spec bound to a resource", () => {
  it("reads the schema's pattern as JSON Schema does, and names one it cannot read", () => {
    const resource = (pattern: string) =>
      defineResource({
        platform: "admin",
        path: "/tags",
        create: { body: z.object({ name: z.string().regex(new RegExp(pattern, "u")) }) },
      });
    const letters = formSpec({
      url: "/t",
      resource: resource("^\\p{L}+$"),
      fields: { name: text() },
    });
    expect(letters.fields.name?.pattern?.test("Zoë")).toBe(true);
    expect(letters.fields.name?.pattern?.test("p{L}")).toBe(false);
    const odd = defineResource({
      platform: "admin",
      path: "/tags",
      // A pattern no RegExp reads, as a hand-written OpenAPI schema can hold.
      create: { body: z.object({ name: z.string().meta({ pattern: "(" }) }) },
    });
    expect(() => formSpec({ url: "/t", resource: odd, fields: { name: text() } })).toThrow(
      'fields.name: the resource\'s schema has the pattern "(", which JavaScript cannot read; give the field its own pattern().',
    );
    // The field's own pattern wins, so the spec loads.
    expect(
      formSpec({ url: "/t", resource: odd, fields: { name: text().pattern(/^[a-z]+$/) } }).fields
        .name?.pattern,
    ).toEqual(/^[a-z]+$/);
  });

  it("takes what a field does not state from the create schema", () => {
    const spec = formSpec({
      url: "/app/products/new",
      resource: products,
      fields: {
        name: text(),
        sku: text({ label: "SKU" }),
        price: number(),
        stock: number(),
        notes: textarea(),
        category: select({ property: "categoryId", optionLabel: (c) => c.name }),
      },
    });
    expect(spec.resource).toBe(products);
    const { name, sku, price, stock, notes, category } = spec.fields;
    expect(name).toMatchObject({ required: true, minLength: 1, maxLength: 150 });
    expect(sku?.pattern).toEqual(/^[A-Z0-9][A-Z0-9-]{2,31}$/u);
    expect(price).toMatchObject({ required: true, min: 0 });
    expect(price?.max).toBeUndefined();
    // z.int() is bounded by the safe integers in JSON Schema: those are not the API's rules.
    expect(stock).toMatchObject({ required: false, min: 0, step: 1 });
    expect(stock?.max).toBeUndefined();
    // Nullable, so it may be left empty.
    expect(notes).toMatchObject({ required: false, maxLength: 500 });
    expect(category).toMatchObject({ required: true, property: "categoryId" });
    expect(category?.optionLabel?.({ name: "Lamps" })).toBe("Lamps");

    expect(formCases(spec).map((c) => c.title)).toEqual([
      "submits a valid form",
      "rejects missing name",
      "rejects name of 151 characters",
      "rejects missing sku",
      'rejects sku of "!!!"',
      "rejects missing price",
      "rejects price of -1",
      "rejects stock of -1",
      "rejects notes of 501 characters",
      "rejects missing category",
    ]);
  });

  it("lets a field's own constraints and optional() win", () => {
    const spec = formSpec({
      resource: products,
      fields: {
        name: text().optional().maxLength(100, "Too long."),
        price: number().min(1).step(0.01),
      },
    });
    expect(spec.fields.name).toMatchObject({ required: false, maxLength: 100, minLength: 1 });
    expect(spec.fields.price).toMatchObject({ required: true, min: 1, step: 0.01 });
  });

  it("leaves fields alone when the resource has no schema to read", () => {
    const plain = defineResource({ platform: "admin", path: "/notes", sample: () => ({}) });
    const spec = formSpec({ resource: plain, fields: { title: text() } });
    expect(spec.fields.title).toMatchObject({ required: false });
    expect(spec.fields.title?.maxLength).toBeUndefined();
  });

  it("takes property and optionLabel only where they fit", () => {
    expect(() => text({ optionLabel: () => "x" } as never)).toThrow(
      'A text field has no option "optionLabel".',
    );
    expect(text({ property: "title" }).def.property).toBe("title");
  });
});

describe("a field bound to a nested property", () => {
  const orders = defineResource({
    platform: "admin",
    path: "/orders",
    create: {
      body: z.object({
        items: z.array(z.object({ productId: z.int(), quantity: z.int().min(1).max(99) })),
        shippingAddress: z
          .object({
            city: z.string().min(1).max(100),
            postalCode: z.string().regex(/^[0-9]{5}$/),
          })
          .optional(),
      }),
    },
  });

  it("takes its rules from the nested schema, through objects and lists", () => {
    const spec = formSpec({
      url: "/orders/new",
      resource: orders,
      fields: {
        product: select({ property: "items.0.productId", resource: products }),
        quantity: number({ property: "items.0.quantity" }),
        city: text({ property: "shippingAddress.city" }),
        postalCode: text({ property: "shippingAddress.postalCode" }),
        missing: text({ property: "shippingAddress.street" }).optional(),
      },
    });
    expect(spec.fields.quantity).toMatchObject({ required: true, min: 1, max: 99, step: 1 });
    expect(spec.fields.city).toMatchObject({ required: true, minLength: 1, maxLength: 100 });
    expect(spec.fields.postalCode?.pattern?.test("12345")).toBe(true);
    expect(spec.fields.missing?.required).toBe(false);
    expect(spec.fields.product?.resource).toBe(products);
  });

  it("is a choice field's option only", () => {
    expect(() => text({ resource: products } as never)).toThrow(
      'A text field has no option "resource".',
    );
  });
});

describe("a form bound to an action", () => {
  const rename = defineAction(products, "rename", {
    endpoint: "POST /:id/rename",
    body: z.object({ name: z.string().min(3).max(40) }),
  });

  it("takes its fields' rules from the action's body", () => {
    const spec = formSpec({ url: "/products/:id", action: rename, fields: { name: text() } });
    expect(spec.action).toBe(rename);
    expect(spec.fields.name).toMatchObject({ required: true, minLength: 3, maxLength: 40 });
  });

  it("is bound to a resource or an action, not both", () => {
    expect(() =>
      formSpec({ url: "/p", resource: products, action: rename, fields: { name: text() } }),
    ).toThrow("action: a form sends a resource's create or edit, or an action; give one.");
  });
});
