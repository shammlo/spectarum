import { defineResource } from "@spectarum/core";
import { zod } from "@spectarum/data/zod";
import { orders } from "./orders.resource.ts";

/** A note on an order. */
export const OrderNote = zod.object({
  id: zod.number(),
  orderId: zod.number(),
  text: zod.string(),
  createdAt: zod.string(),
  updatedAt: zod.string(),
});

/**
 * An order's notes: a nested resource, `/orders/:orderId/notes`. Each test gets an order of its
 * own (`dependsOn`), and the notes are made on it.
 */
export const orderNotes = defineResource({
  platform: "admin",
  path: "/orders/:orderId/notes",
  dependsOn: { orderId: orders },
  list: { response: OrderNote },
  retrieve: { response: OrderNote },
  create: { body: zod.object({ text: zod.string().max(500) }) },
  update: true,
  patch: true,
  delete: true,
});
