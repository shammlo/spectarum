import { defineResource } from "@spectarum/core";
import { zod } from "@spectarum/data/zod";
import { refund } from "../../admin/orders/orders.actions.ts";
import { Address, orders } from "../../admin/orders/orders.resource.ts";

/** An order as its customer sees it: with its products' names. */
export const MyOrder = zod.object({
  id: zod.number(),
  status: zod.enum(["pending", "paid", "cancelled", "refunded"]),
  total: zod.number(),
  items: zod.array(
    zod.object({
      productId: zod.number(),
      productName: zod.string(),
      quantity: zod.number(),
      unitPrice: zod.number(),
    }),
  ),
  shippingAddress: Address.nullable(),
  createdAt: zod.string(),
});

/** The signed-in customer's own orders, as the shop's app places and lists them. */
export const myOrders = defineResource({
  platform: "customer",
  path: "/orders",
  table: {
    response: MyOrder,
    filters: {
      status: { kind: "choices", values: ["pending", "paid", "cancelled", "refunded"] },
    },
    ordering: ["total", "createdAt"],
    pagination: true,
  },
  retrieve: { response: MyOrder },
  create: {
    body: zod.object({
      items: zod.array(zod.object({ productId: zod.number(), quantity: zod.number() })),
      shippingAddress: Address.optional(),
    }),
  },
  // The same published product a member of staff's order needs.
  dependsOn: orders.dependsOn,
  // A customer cannot delete an order: the staff do, once it is refunded.
  cleanup: async ({ id, call, platform }) => {
    await call(refund, { id });
    return platform("admin").delete(`/orders/${id}`);
  },
});
