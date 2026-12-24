import { defineResource } from "@spectarum/core";
import { zod } from "@spectarum/data/zod";
import { publish } from "../../admin/products/products.actions.ts";
import { products } from "../../admin/products/products.resource.ts";

/** What a customer sees of a product: the price they pay, and whether it is in stock. */
export const CatalogItem = zod.object({
  id: zod.number(),
  name: zod.string(),
  description: zod.string().nullable(),
  price: zod.number(),
  categoryId: zod.number(),
  category: zod.string(),
  inStock: zod.boolean(),
});

/**
 * What is on sale, as the shop's app lists it. Customers cannot make a product: the tests make
 * theirs as the staff do, through the admin API, and publish it.
 */
export const catalog = defineResource({
  platform: "customer",
  path: "/products",
  table: {
    response: CatalogItem,
    search: ["name"],
    filters: { categoryId: "id" },
    ordering: ["price", "name"],
    defaultOrdering: "name",
    pagination: { total: "meta.total", maxSize: 100, size: "meta.page_size" },
    rejects: true,
  },
  retrieve: { response: CatalogItem },
  dependsOn: {
    id: async ({ create, call }) => {
      const product = await create(products, { stock: 5 });
      return (await call(publish, { id: product.id }, { expect: 200 })).body;
    },
  },
});
