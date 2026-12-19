import { crudSuite } from "@spectarum/core";
import { cancel, pay, refund } from "./orders.actions.ts";
import { orders } from "./orders.resource.ts";

export default crudSuite(orders, {
  title: "Orders",
  // Orders have no search; the newest come first, so a fresh order is on page 1.
  table: { query: () => ({ ordering: "-createdAt" }) },
  actions: [pay, cancel, refund],
});
