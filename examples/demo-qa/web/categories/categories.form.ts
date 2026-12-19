import { file, formSpec, text, textarea } from "@spectarum/ui";
import { categories } from "../../api/admin/categories/categories.resource.ts";

/** The category page: data-spectarum-* hooks, and an image uploaded after the category is made. */
export const categoryForm = formSpec({
  name: "category form",
  url: "/app/categories/new",
  resource: categories,
  fields: {
    name: text(),
    description: textarea(),
    image: file()
      .accept(["image/png", "image/jpeg", "image/webp"])
      .maxSize(1024 * 1024),
  },
  success: { element: "[data-spectarum-success]" },
});
