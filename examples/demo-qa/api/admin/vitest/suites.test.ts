import { register } from "@spectarum/vitest";
import { rolesSuite as roles, usersSuite as users } from "../access/access.suite.ts";
import categories from "../categories/categories.suite.ts";
import customers from "../customers/customers.suite.ts";
import orderNotes from "../orders/notes.suite.ts";
import orders from "../orders/orders.suite.ts";
import priceList from "../price-list/price-list.suite.ts";
import pricing from "../pricing/pricing.suite.ts";
import products from "../products/products.suite.ts";
import savedViews from "../saved-views/saved-views.suite.ts";
import signIn from "../sign-in/sign-in.suite.ts";
import staff from "../staff/staff.suite.ts";

// The same suites the modules' spec files register on Playwright, on Vitest. A project on one
// runner does not need this folder; demo-qa has it to show both runners pass the same suites.
register({
  categories,
  customers,
  orderNotes,
  orders,
  priceList,
  pricing,
  products,
  roles,
  savedViews,
  signIn,
  staff,
  users,
});
