import { detailSuite, openLink, tableSuite, textOf } from "@spectarum/appium";
import { suite, testCase } from "@spectarum/core";
import { register } from "@spectarum/vitest";
import { pay } from "../api/admin/orders/orders.actions.ts";
import { myOrders } from "../api/customer/orders/orders.resource.ts";
import { app, asLena, link } from "./app.ts";
import { myOrdersList, orderScreen } from "./orders.pages.ts";

const options = { app, link, beforeOpen: asLena };

register([
  tableSuite(myOrdersList, { ...options, detail: orderScreen }),
  detailSuite(orderScreen, options),
  // The app and the staff's API together: what one does, the other shows.
  suite(
    "orders, from both sides",
    [
      testCase("shows an order paid once the staff take the money", async (context) => {
        const driver = await app.open();
        await asLena(driver, context);
        const order = await context.create(myOrders);
        await context.call(pay, { id: order.id }, { expect: 200 });
        await openLink(driver, `${link}/orders/${order.id}`);
        context.assert.equal(await textOf(driver, "status"), "paid");
      }),
      testCase("does not open another customer's order", async (context) => {
        const driver = await app.open();
        await asLena(driver, context);
        const omar = await context.as("omar");
        const { body } = await context.build(myOrders);
        const theirs = await omar.client(myOrders).create(body, { expect: 201 });
        await openLink(driver, `${link}/orders/${theirs.body.id}`);
        context.assert.equal(await textOf(driver, "problem"), "Not found.");
      }),
    ],
    { serial: true },
  ),
]);
