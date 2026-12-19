import { defineResource, self } from "@spectarum/core";
import { zod } from "@spectarum/data/zod";
import { products } from "../products/products.resource.ts";

/** A product's row in the price list. */
export const PriceRow = zod.object({
  id: zod.number(),
  productId: zod.number(),
  productName: zod.string(),
  price: zod.number(),
  updatedAt: zod.string(),
});

/**
 * The price list: the API keeps a row for every product, so there is no create, and no delete.
 * Only the price can be changed.
 */
export const priceList = defineResource({
  platform: "admin",
  path: "/price-list",
  dependsOn: {
    // The row a test works on: create a product (with its category), then find the row that
    // is its. The product goes when the test ends, and its row with it.
    id: async ({ create, find }) => {
      const product = await create(products);
      return find(self, { productId: product.id });
    },
  },
  list: { response: PriceRow, permission: "price_list.view" },
  retrieve: { response: PriceRow, permission: "price_list.view" },
  // Its body gives the update's valid payload and its invalid cases: missing price, price of -1.
  update: { body: zod.object({ price: zod.number().min(0) }), permission: "price_list.change" },
});
