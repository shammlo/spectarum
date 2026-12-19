// resources/categories.ts
import { defineResource } from "@spectarum/core";
import { zod } from "@spectarum/data/zod";

export const categories = defineResource({
  platform: "api",
  path: "/categories",
  // One key per operation the API has; one you leave out does not exist.
  retrieve: { response: zod.object({ id: zod.number(), name: zod.string() }) },
  create: {
    // What a create accepts: test data and invalid cases come from it.
    // Names must be unique, so each comes from unique(): no clashes between parallel workers.
    body: zod.object({ name: zod.string({ unique: "category" }).min(1).max(100) }),
  },
  update: true, // sends what create accepts
  delete: true,
});
