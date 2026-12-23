import { formSpec, text, textarea } from "@spectarum/ui";
import { categories } from "../resources/index.ts";

/**
 * The app's edit screen for a category, opened by the deep link
 * `spectarum-demo://app/categories/<id>/edit`. Each case creates the category through the demo
 * API, opens its screen, and after a valid case reads it back to check the edit was saved.
 */
export const editCategoryForm = formSpec({
  name: "edit category form",
  resource: categories,
  url: "/categories/:id/edit",
  fields: {
    name: text(),
    description: textarea(),
  },
  submit: { name: "Save category" },
  success: { text: "Category saved" },
});
