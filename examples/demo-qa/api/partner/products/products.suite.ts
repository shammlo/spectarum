import { crudSuite } from "@spectarum/core";
import { publish } from "../../admin/products/products.actions.ts";
import { products } from "../../admin/products/products.resource.ts";
import { partnerProducts } from "./products.resource.ts";

export default crudSuite(partnerProducts, {
  title: "Partner products",
  // Partners only see published products: make one through the admin API, then look for it.
  list: {
    dependsOn: {
      id: async ({ create, call }) => {
        const product = await create(products, { stock: 3 });
        const published = await call(publish, { id: product.id }, { expect: 200 });
        return { ...published.body, inStock: true };
      },
    },
  },
  unauthenticated: true, // no X-Api-Key → 401
});
