import { conflict } from "../errors.ts";
import type { Category } from "../store.ts";
import { crudRoutes, findById } from "./crud.ts";
import { readImage, saveImage } from "./media.ts";

export const categories = crudRoutes<Category>({
  name: "category",
  sequence: "categories",
  table: (store) => store.categories,
  serverDefaults: () => ({ image_url: null }),
  spec: {
    name: { type: "string", required: true, maxLength: 100 },
    description: { type: "string", nullable: true, maxLength: 500 },
  },
  // Create and update may send the image beside the fields, as multipart: one request.
  images: { image: { folder: "categories", urlField: "image_url" } },
  list: {
    search: ["name", "description"],
    ordering: ["id", "name", "created_at"],
    filters: {},
    defaultOrdering: "id",
  },
  check(store, input, existing) {
    const name = typeof input.name === "string" ? input.name.toLowerCase() : undefined;
    const taken = [...store.categories.values()].some(
      (other) => other.id !== existing?.id && other.name.toLowerCase() === name,
    );
    return taken
      ? [{ path: ["name"], code: "unique", message: "category with this name already exists." }]
      : [];
  },
  beforeDelete(store, category) {
    // Products in the trash do not count: restoring one whose category is gone is a 409.
    const inUse = [...store.products.values()].some((p) => p.category_id === category.id);
    if (inUse) throw conflict("Cannot delete a category that still has products.", "protected");
  },
})
  // The image alone, multipart: exercises form-data and file handling in clients.
  .post("/:id{[0-9]+}/image", async (c) => {
    const category = findById(c.var.store.categories, c.req.param("id"));
    const file = await readImage(c, "image");
    category.image_url = await saveImage(c.var.store, "categories", category.id, file);
    category.updated_at = c.var.store.timestamp();
    return c.json({ data: category });
  });
