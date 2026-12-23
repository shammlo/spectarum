import { defineResource } from "@spectarum/core";
import { zod } from "@spectarum/data/zod";

/** The demo API's categories: what the app's forms save and its list searches. */
export const categories = defineResource({
  platform: "api",
  path: "/categories",
  list: { search: ["name", "description"] },
  retrieve: {
    response: zod.object({
      id: zod.number(),
      name: zod.string(),
      description: zod.string().nullable(),
    }),
  },
  create: {
    body: zod.object({
      name: zod.string({ unique: "category" }).min(1).max(100),
      description: zod.string().max(500).nullable().optional(),
    }),
  },
  update: true, // sends what create accepts
  delete: true,
});
