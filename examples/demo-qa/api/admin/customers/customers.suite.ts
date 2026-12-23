import { crudSuite } from "@spectarum/core";
import { customers } from "./customers.resource.ts";

export default crudSuite(customers, {
  title: "Customers",
  // The table's meta names no filters: customers are only searched and ordered.
  table: { except: ["filters"] },
  // A name of exactly 100 characters is taken, and stored whole.
  boundaries: true,
});
