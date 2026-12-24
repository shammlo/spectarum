import { defineResource } from "@spectarum/core";
import { zod } from "@spectarum/data/zod";

/** A saved view as the API returns it. */
export const SavedView = zod.object({
  id: zod.number(),
  name: zod.string(),
  section: zod.enum(["products", "orders", "customers"]),
  query: zod.string(),
  pinned: zod.boolean(),
  createdAt: zod.string(),
});

/** A section's filters under a name, private to whoever saved them: no permission, only an owner. */
export const savedViews = defineResource({
  platform: "admin",
  path: "/saved-views",
  table: { response: SavedView, search: ["name"], ordering: ["name"], pagination: true },
  retrieve: { response: SavedView },
  create: {
    body: zod.object({
      name: zod.string({ unique: "view" }).min(1).max(60),
      section: zod.enum(["products", "orders", "customers"]),
      query: zod.string({ static: "status=draft" }).max(500).optional(),
    }),
  },
  update: true,
  patch: true,
  delete: true,
});
