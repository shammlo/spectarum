import { select, tableSpec } from "@spectarum/ui";
import { products } from "../resources/index.ts";

/** The app's list of products, filtered by status. A long press on a row shows its Delete. */
export const productsTable = tableSpec({
  url: "/products",
  resource: products,
  row: "name",
  columns: { name: "Name", sku: "SKU", status: "Status" },
  filters: { status: select({ label: "Status" }).options(["draft", "published", "archived"]) },
  delete: {},
});
