import { register } from "@spectarum/vitest";
import account from "../account/account.suite.ts";
import catalog from "../catalog/catalog.suite.ts";
import myOrders from "../orders/orders.suite.ts";

// The same suites as the customer modules' spec files, on Vitest.
register({ account, catalog, myOrders });
