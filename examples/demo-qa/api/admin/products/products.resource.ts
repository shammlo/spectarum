import { defineResource, unknownReference } from "@spectarum/core";
import { zod } from "@spectarum/data/zod";
import { categories } from "../categories/categories.resource.ts";

export const Product = zod.object({
  id: zod.number(),
  name: zod.string(),
  sku: zod.string(),
  price: zod.number(),
  stock: zod.number().int(),
  status: zod.enum(["draft", "published", "archived"]),
  categoryId: zod.number(),
});

/**
 * What the API accepts. Valid payloads are generated from it, and so are the invalid cases its
 * rules imply. `status` is left out: a product starts as a draft and is published with an action.
 */
const ProductCreate = zod.object({
  name: zod.string({ faker: "commerce.productName" }).min(1).max(150),
  sku: zod.string({ unique: true }).regex(/^[A-Z0-9][A-Z0-9-]{2,31}$/),
  price: zod.number().min(0),
  stock: zod.int().min(0).optional(),
  categoryId: zod.int(),
  // What the web app's product page has besides: all optional. Tags, channels and a discount
  // are left to the page's spec: the API sorts lists, and a discount changes order totals.
  description: zod.string().max(2000).nullable().optional(),
  reorderLevel: zod.int().min(0).nullable().optional(),
  availableFrom: zod.iso.date().nullable().optional(),
});

/** Everything true of products, one operation at a time. Its actions are in `products.actions.ts`. */
export const products = defineResource({
  platform: "admin",
  path: "/products",
  dependsOn: { categoryId: categories },
  table: {
    permission: "products.view",
    search: ["name", "sku"],
    // Field names as the tests see them; sent as category_id and created_at (requestKeys: "snake").
    filters: { status: "choices", categoryId: "id" },
    ordering: ["price", "name", "createdAt"],
    defaultOrdering: "id",
    pagination: true,
    rejects: true,
  },
  retrieve: { response: Product, permission: "products.view" },
  create: {
    body: ProductCreate,
    permission: ["products.add", "categories.view"],
    // Generated: one case per rule of the body, "rejects duplicate sku" (it is unique) and
    // "rejects unknown categoryId" (dependsOn fills it), each expecting 422.
    negative: { expect: { status: 422 } },
    // Besides those: what a schema cannot know.
    invalid: [
      {
        id: "PROD-IV-01",
        title: "rejects an empty body",
        defaults: false,
        data: {},
        expect: { status: 422, errors: { name: "required", sku: "required", price: "required" } },
      },
    ],
  },
  update: { permission: "products.change", invalid: [unknownReference("categoryId")] },
  patch: true,
  delete: { permission: "products.delete" },
});
