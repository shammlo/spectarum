import { defineAction, self } from "@spectarum/core";
import { Product, products } from "./products.resource.ts";

/** A draft goes on sale. */
export const publish = defineAction(products, "publish", {
  endpoint: "POST /:id/publish",
  response: Product,
  permission: "products.change",
  tests: {
    "publishes a draft": async ({ send, client, assert, record: product }) => {
      const published = await send({}, { expect: 200 });
      assert.equal(published.body.status, "published");
      const stored = await client(products).retrieve(product.id, { expect: 200 });
      assert.equal(stored.body.status, "published");
    },
    "cannot publish twice": async ({ send }) => {
      await send({}, { expect: 200 });
      await send({}, { expect: 409 });
    },
  },
});

/** A published product leaves the shop; it can no longer be ordered. */
export const archive = defineAction(products, "archive", {
  endpoint: "POST /:id/archive",
  response: Product,
  permission: "products.change",
  // Only a published product can be archived.
  dependsOn: {
    id: async ({ create, call }) => {
      const product = await create(products);
      return (await call(publish, { id: product.id }, { expect: 200 })).body;
    },
  },
  tests: {
    "archives a published product": async ({ send, assert }) => {
      const archived = await send({}, { expect: 200 });
      assert.equal(archived.body.status, "archived");
    },
    "cannot archive a draft": {
      dependsOn: { id: self }, // a plain draft, not the action's published one
      run: async ({ send }) => {
        await send({}, { expect: 409 });
      },
    },
  },
});
