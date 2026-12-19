import { crudSuite } from "@spectarum/core";
import { priceList } from "./price-list.resource.ts";

// Every test that needs a row (retrieve, update, "includes the record") creates a product
// first, as the resource's `target` says.
export default crudSuite(priceList, {
  title: "Price list",
  unauthenticated: true,
  permissions: true,
});
