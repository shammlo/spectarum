import { formSpec, text, textarea } from "@spectarum/ui";
import { categories } from "../resources/index.ts";

/**
 * The app's category form, which creates the category through the demo API. Bound to the
 * resource: its rules come from the create schema, each case's values are built through the API,
 * and the category a valid case creates is found by its name and deleted.
 */
export const categoryForm = formSpec({
  name: "category form",
  resource: categories,
  fields: {
    name: text(),
    description: textarea(),
  },
  open: { name: "New category" },
  submit: { name: "Save category" },
  success: { text: "Category saved" },
});
