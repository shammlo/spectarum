import { defineResource } from "@spectarum/core";
import { zod } from "@spectarum/data/zod";

export const Category = zod.object({
  id: zod.number(),
  name: zod.string(),
  description: zod.string().nullable(),
  imageUrl: zod.string().nullable(),
});

export const categories = defineResource({
  platform: "admin",
  path: "/categories",
  // Two people editing one category cannot overwrite each other: ETag, If-Match, 412.
  versioned: true,
  table: {
    permission: "categories.view",
    search: ["name", "description"],
    ordering: ["name", "createdAt"],
    defaultOrdering: "id",
    pagination: true,
  },
  retrieve: { response: Category, permission: "categories.view" },
  create: {
    body: zod.object({
      // Names are unique, so each one comes from `unique()`.
      name: zod.string({ unique: "category" }).min(1).max(100),
      description: zod.string().max(500).nullable().optional(),
    }),
    permission: "categories.add",
  },
  update: { permission: "categories.change" },
  patch: true,
  delete: { permission: "categories.delete" },
});
