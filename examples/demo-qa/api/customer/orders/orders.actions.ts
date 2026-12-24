import { defineAction } from "@spectarum/core";
import { pay } from "../../admin/orders/orders.actions.ts";
import { MyOrder, myOrders } from "./orders.resource.ts";

/** A customer calls off an order they have not paid. */
export const cancelMine = defineAction(myOrders, "cancel", {
  endpoint: "POST /:id/cancel",
  response: MyOrder,
  tests: {
    "cancels an unpaid order": async ({ send, assert }) => {
      const cancelled = await send({}, { expect: 200 });
      assert.equal(cancelled.body.status, "cancelled");
    },
    "cannot cancel a paid order": async ({ send, call, record: order }) => {
      await call(pay, { id: order.id }, { expect: 200 });
      await send({}, { expect: 409 });
    },
  },
});
