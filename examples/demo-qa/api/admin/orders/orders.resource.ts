import { defineResource } from "@spectarum/core";
import { zod } from "@spectarum/data/zod";
import { publish } from "../products/products.actions.ts";
import { products } from "../products/products.resource.ts";

/** Where an order goes: a nested object, so its fields get their own invalid cases. */
export const Address = zod.object({
  line1: zod.string().min(1).max(200),
  city: zod.string().min(1).max(100),
  postalCode: zod.string().regex(/^[0-9]{5}$/),
  country: zod.enum(["IQ", "DE", "US"]),
});

export const Order = zod.object({
  id: zod.number(),
  status: zod.string(),
  total: zod.number(),
  items: zod.array(
    zod.object({ productId: zod.number(), quantity: zod.number(), unitPrice: zod.number() }),
  ),
  shippingAddress: Address.nullable(),
  /** By the staff, or by a customer: in the shop's app, or anywhere else. */
  placedFrom: zod.enum(["staff", "app", "web"]),
});

export const orders = defineResource({
  platform: "admin",
  path: "/orders",
  table: {
    permission: "orders.view",
    filters: {
      status: { kind: "choices", values: ["pending", "paid", "cancelled", "refunded"] },
      // Narrowed by day: ?created_after=2026-01-31&created_before=2026-02-28.
      createdAt: { kind: "date-range", min: "createdAfter", max: "createdBefore", day: true },
    },
    ordering: ["total", "createdAt"],
  },
  retrieve: { response: Order },
  create: {
    // `shippingAddress` is optional, and generated data fills it, so the generated cases
    // include `rejects missing shippingAddress.city`, `rejects shippingAddress.postalCode of
    // "!!!"` and the rest: each changes one field of a valid address.
    body: zod.object({
      items: zod.array(zod.object({ productId: zod.number(), quantity: zod.number() })),
      shippingAddress: Address.optional(),
    }),
    // What the schema does not say: a dotted key reaches one field inside a valid body.
    invalid: [
      {
        title: "rejects an item with quantity 0",
        data: { "items.0.quantity": 0 },
        expect: { status: 422, errors: { "items.0.quantity": "too_small" } },
      },
      {
        title: "rejects a postal code with letters",
        data: { "shippingAddress.postalCode": "AB123" },
        expect: { status: 422, errors: { "shippingAddress.postalCode": {} } },
      },
    ],
  },
  delete: true,
  // An order needs a published product in stock; one is created (and deleted) per order.
  dependsOn: async ({ create, call }) => {
    const product = await create(products, { stock: 10 });
    await call(publish, { id: product.id }, { expect: 200 });
    return { items: [{ productId: product.id, quantity: 1 }] };
  },
  // A paid order cannot be deleted: refund it first. Refunding any other order answers 409,
  // which `call` returns without failing, so the delete still runs. The action is named, not
  // imported: orders.actions.ts imports this file.
  cleanup: async ({ id, call, http }) => {
    await call("refund", { id });
    return http.delete(`/orders/${id}`);
  },
});
