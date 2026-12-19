import { makeFile } from "@spectarum/data";
import { expect, test } from "@spectarum/vitest";
import { uploadImage } from "../categories/categories.actions.ts";
import { categories } from "../categories/categories.resource.ts";

// An action can be called from any test; its own tests are in `uploadImage`'s definition.
test("a category image is uploaded as multipart", async ({ api, create }) => {
  const category = await create(categories);
  const res = await api.call(
    uploadImage,
    { id: category.id, body: { image: makeFile("image") } }, // a small valid PNG
    { expect: 200 },
  );
  expect(res.body.imageUrl).toMatch(`/media/categories/${category.id}/`);
});
