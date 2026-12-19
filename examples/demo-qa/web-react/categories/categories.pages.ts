import { file, formSpec, tableSpec, text, textarea } from "@spectarum/ui";
import { categories } from "../../api/admin/categories/categories.resource.ts";

// The React app's categories: a data table, and a category's edit page, which previews a new
// image before it uploads it.

export const categoriesTable = tableSpec({
  url: "/app/categories",
  resource: categories,
  row: "name",
  columns: {
    name: "Name",
    description: { label: "Description", text: (category) => String(category.description ?? "—") },
  },
  rowMenu: "Actions",
  delete: { success: { text: "Deleted 1 category." } },
  columnToggle: "Columns",
  bulk: { action: /^Delete selected/ },
  summary: /(\d+) categor(?:y|ies)/,
  keepsState: true,
  permissions: { "Add category": "categories.add" },
  denied: { text: /do not have permission/ },
});

/** A category's edit page, on a category each case creates. */
export const categoryEditForm = formSpec({
  name: "category edit form",
  url: "/app/categories/:id/edit",
  resource: categories,
  fields: {
    name: text({ label: "Category name" }),
    description: textarea(),
    image: file({ label: /^Image/ })
      .accept(["image/png", "image/jpeg", "image/webp"])
      .maxSize(1024 * 1024),
  },
  submit: { name: "Save changes" },
  success: { text: /^Category ".+" updated\.$/ },
});
