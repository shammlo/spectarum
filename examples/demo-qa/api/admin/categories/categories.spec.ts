import { makeFile } from "@spectarum/data";
import { expect, register, test } from "@spectarum/playwright";
import { uploadImage } from "./categories.actions.ts";
import { categories } from "./categories.resource.ts";
import categoriesSuite from "./categories.suite.ts";

// What categories.suite.ts asks for, as Playwright tests.
register({ categories: categoriesSuite });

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
