import { defineResource } from "@spectarum/core";
import { zod } from "@spectarum/data/zod";
import { categories } from "./categories.ts";

const status = zod.enum(["draft", "published", "archived"]);

/**
 * The demo API's products, each in a category made for it: what the app's list filters. The
 * list has no search box, so none is described.
 */
export const products = defineResource({
  platform: "api",
  path: "/products",
  dependsOn: { category_id: categories },
  list: { filters: { status: "choices" } },
  retrieve: {
    response: zod.object({ id: zod.number(), name: zod.string(), sku: zod.string(), status }),
  },
  create: {
    body: zod.object({
      name: zod.string({ unique: "product" }).min(1).max(150),
      sku: zod.string({ unique: true }).regex(/^[A-Z0-9][A-Z0-9-]{2,31}$/),
      price: zod.number().min(0),
      category_id: zod.int(),
      status,
    }),
  },
  delete: true,
});
