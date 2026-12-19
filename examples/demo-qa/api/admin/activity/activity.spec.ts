import { expect, test } from "@spectarum/playwright";
import { categories } from "../categories/categories.resource.ts";

// The activity log, `GET /activity`: every change made through the API, newest first. It is
// read only, so there is no resource to make records with: each test makes a change of its own
// and finds it in the log.

type Entry = { action: string; resource: string; objectId: number | null; objectName: string };

test("logs a change: what was done, to what, by whom", async ({ api, create }) => {
  const category = await create(categories);
  const { body } = await api.platform("admin").get("/activity", {
    query: { search: category.name, resource: "categories" },
    expect: 200,
  });
  // The client reads the list out of its `data` envelope.
  const entries = body as Entry[];
  expect(entries).toContainEqual(
    expect.objectContaining({
      action: "created",
      resource: "categories",
      objectId: category.id,
      objectName: category.name,
    }),
  );
});

test("needs activity.view", async ({ as }) => {
  await (await as(["products.view"])).http().get("/activity", { expect: 403 });
  await (await as(["activity.view"])).http().get("/activity", { expect: 200 });
});
