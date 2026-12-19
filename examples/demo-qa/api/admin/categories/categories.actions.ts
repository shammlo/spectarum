import { defineAction, invalid } from "@spectarum/core";
import { zod } from "@spectarum/data/zod";
import { Category, categories } from "./categories.resource.ts";

/** Sets a category's image. Sent as multipart, because the body holds a file. */
export const uploadImage = defineAction(categories, "uploadImage", {
  endpoint: "POST /:id/image",
  multipart: true,
  body: zod.object({
    image: zod.file({ file: "image" }).mime(["image/png", "image/jpeg", "image/webp"]),
  }),
  response: Category,
  permission: "categories.change",
  invalid: [
    invalid("image", new File(["%PDF-1.4"], "manual.pdf", { type: "application/pdf" }), "invalid", {
      title: "rejects a PDF",
      expect: { status: 422 },
    }),
  ],
  tests: {
    "stores the image and shows its url": async ({ send, client, assert, record: category }) => {
      const updated = await send(); // a small generated PNG
      assert.equal(updated.status, 200);
      const url = updated.body.imageUrl ?? "";
      assert.ok(url.startsWith(`/media/categories/${category.id}/`), `image url ${url}`);
      const stored = await client(categories).retrieve(category.id, { expect: 200 });
      assert.equal(stored.body.imageUrl, updated.body.imageUrl);
    },
  },
});
