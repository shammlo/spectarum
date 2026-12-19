import { defineResource } from "@spectarum/core";
import { zod } from "@spectarum/data/zod";

/** What a partner sees of a product: no stock count, only whether it is in stock. */
export const PartnerProduct = zod.object({
  id: zod.number(),
  name: zod.string(),
  sku: zod.string(),
  price: zod.number(),
  inStock: zod.boolean(),
});

/**
 * The partner API's catalogue: published products, read-only. Partners cannot create anything,
 * so its tests make their products through the admin API (see the suite).
 */
export const partnerProducts = defineResource({
  platform: "partner",
  path: "/products",
  list: { response: PartnerProduct },
});
