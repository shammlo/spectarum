import { defineAction } from "@spectarum/core";
import { products } from "../products/products.resource.ts";
import { Order, orders } from "./orders.resource.ts";

/** Pays a pending order: its products' stock is reserved. */
export const pay = defineAction(orders, "pay", {
  endpoint: "POST /:id/pay",
  response: Order,
  tests: {
    "pays a pending order and reserves its stock": async ({
      send,
      client,
      assert,
      record: order,
    }) => {
      const item = order.items[0];
      if (!item) throw new Error("the order has no items");
      const before = await client(products).retrieve(item.productId, { expect: 200 });
      const paid = await send({}, { expect: 200 });
      assert.equal(paid.body.status, "paid");
      const after = await client(products).retrieve(item.productId, { expect: 200 });
      assert.equal(after.body.stock, before.body.stock - item.quantity);
    },
  },
});

/** Cancels a pending order. */
export const cancel = defineAction(orders, "cancel", {
  endpoint: "POST /:id/cancel",
  response: Order,
  tests: {
    "cancels a pending order": async ({ send, assert }) => {
      const cancelled = await send({}, { expect: 200 });
      assert.equal(cancelled.body.status, "cancelled");
    },
    "cannot cancel a paid order": async ({ send, call, record: order }) => {
      await call(pay, { id: order.id }, { expect: 200 });
      await send({}, { expect: 409 });
    },
  },
});

/** Refunds a paid order: its stock comes back. */
export const refund = defineAction(orders, "refund", {
  endpoint: "POST /:id/refund",
  response: Order,
  // Only a paid order can be refunded.
  dependsOn: {
    id: async ({ create, call }) => {
      const order = await create(orders);
      return (await call(pay, { id: order.id }, { expect: 200 })).body;
    },
  },
  tests: {
    "refunds a paid order": async ({ send, assert }) => {
      const refunded = await send({}, { expect: 200 });
      assert.equal(refunded.body.status, "refunded");
    },
  },
});
