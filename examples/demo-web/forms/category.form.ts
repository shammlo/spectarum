import { file, formSpec, text, textarea } from "@spectarum/ui";

/** The category form: data-spectarum attributes on every part, and an image upload. */
export const categoryForm = formSpec({
  name: "category form",
  url: "/app/categories/new",
  fields: {
    name: text({ unique: "category" }).required().maxLength(100),
    description: textarea().maxLength(500),
    image: file()
      .accept(["image/png", "image/jpeg", "image/webp"])
      .maxSize(1024 * 1024),
  },
  // Submit and success come from data-spectarum-submit and data-spectarum-success.
  success: {
    element: "[data-spectarum-success]",
    response: { method: "POST", path: "/api/v1/categories", status: 201 },
  },
});
