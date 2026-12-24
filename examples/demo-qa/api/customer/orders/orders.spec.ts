import { expect, register, test } from "@spectarum/playwright";
import { pay } from "../../admin/orders/orders.actions.ts";
import { orders } from "../../admin/orders/orders.resource.ts";
import { myOrders } from "./orders.resource.ts";
import suite from "./orders.suite.ts";

register({ myOrders: suite });

// One order, from both sides of the counter.
test("the staff see an order placed in the app, and the customer sees it paid", async ({
  api,
  create,
  call,
}) => {
  const placed = await create(myOrders);
  const seen = await api.orders.retrieve(placed.id, { expect: 200 });
  // The customer platform's user agent is the app's.
  expect(seen.body).toMatchObject({ status: "pending", total: placed.total, placedFrom: "app" });

  await call(pay, { id: placed.id }, { expect: 200 });
  const paid = await api.myOrders.retrieve(placed.id, { expect: 200 });
  expect(paid.body.status).toBe("paid");
});

test("an order the staff make for nobody is in no customer's list", async ({ api, create }) => {
  const order = await create(orders);
  await api.myOrders.retrieve(order.id, { expect: 404 });
});
