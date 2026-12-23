import { crudSuite } from "@spectarum/core";
import { cancelMine } from "./orders.actions.ts";
import { myOrders } from "./orders.resource.ts";

export default crudSuite(myOrders, {
  title: "My orders",
  table: { query: () => ({ ordering: "-createdAt" }) },
  actions: [cancelMine],
  unauthenticated: true,
  // Omar may not see, find or cancel what Lena ordered.
  ownership: { owner: "lena", other: "omar" },
  // Nobody orders at a price, or in a state, of their own choosing.
  protectedFields: true,
});
