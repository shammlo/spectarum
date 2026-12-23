import { detailSpec, tableSpec } from "@spectarum/ui";
import { categories } from "../resources/index.ts";

/** The app's list of categories, searched through the demo API. */
export const categoriesTable = tableSpec({
  url: "/categories",
  resource: categories,
  row: "name",
  columns: { name: "Name", description: "Description" },
  empty: "No categories found",
  delete: {},
});

/** One category's screen, opened by its row or by a deep link. */
export const categoryDetail = detailSpec({
  url: "/categories/:id",
  resource: categories,
  values: { name: "Name", description: "Description" },
});
