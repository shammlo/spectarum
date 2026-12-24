import { defineResource } from "@spectarum/core";
import { zod } from "@spectarum/data/zod";
import { detailSpec, tableSpec } from "@spectarum/ui";
import { categories } from "../api/admin/categories/categories.resource.ts";

/**
 * A product on sale, made as the staff make one: through the admin API, published at once. A
 * customer cannot make any, so each case of the app's shop starts here.
 */
export const productsOnSale = defineResource({
  platform: "admin",
  path: "/products",
  dependsOn: { categoryId: categories },
  table: { search: ["name"] },
  retrieve: true,
  create: {
    body: zod.object({
      name: zod.string({ unique: "lamp" }).min(1).max(150),
      sku: zod.string({ unique: true }).regex(/^[A-Z0-9][A-Z0-9-]{2,31}$/),
      price: zod.number({ static: 24.5 }),
      stock: zod.int({ static: 5 }),
      status: zod.string({ static: "published" }),
      categoryId: zod.int(),
    }),
    response: zod.object({ id: zod.number(), name: zod.string(), price: zod.number() }),
  },
  delete: true,
});

const money = (value: unknown) => `$${Number(value).toFixed(2)}`;

/** The first tab: what is on sale, searched as you type. */
export const shop = tableSpec({
  name: "shop",
  url: "/products",
  resource: productsOnSale,
  row: "name",
  columns: { name: "Name", price: { label: "Price", text: (product) => money(product.price) } },
  empty: "Nothing found",
});

/** One product's screen, opened by its row or by a deep link. */
export const productScreen = detailSpec({
  name: "product screen",
  url: "/products/:id",
  resource: productsOnSale,
  values: { name: "Name", price: { label: "Price", text: (product) => money(product.price) } },
});
