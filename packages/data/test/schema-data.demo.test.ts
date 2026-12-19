import {
  auth,
  ConfigError,
  createSession,
  type DataSource,
  defineAction,
  defineConfig,
  defineResource,
  env,
  errorAdapters,
  fetchTransport,
  resolveConfig,
} from "@spectarum/core";
import { createRunContext } from "@spectarum/core/internal";
import { createApp } from "@spectarum-examples/demo-api";
import { DEMO_USERS } from "@spectarum-examples/demo-api/credentials";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { generate, makeFile, random, schemaData } from "../src/index.js";

const Category = z.object({ id: z.number(), name: z.string() });
const categories = defineResource({
  platform: "admin",
  path: "/categories",
  list: true,
  retrieve: { response: Category },
  create: { body: z.object({ name: z.string().max(100).meta({ unique: "category" }) }) },
  update: true,
  patch: true,
  delete: true,
});

const Product = z.object({
  id: z.number(),
  name: z.string(),
  sku: z.string(),
  price: z.number(),
  stock: z.number(),
  categoryId: z.number(),
});
const ProductCreate = z.object({
  name: z.string().min(2).max(150).meta({ faker: "commerce.productName" }),
  sku: z
    .string()
    .regex(/^[A-Z0-9][A-Z0-9-]{2,31}$/)
    .meta({ unique: true }),
  price: z.number().min(0).max(10_000),
  stock: z.int().min(0).optional(),
  categoryId: z.int(),
});
const products = defineResource({
  platform: "admin",
  path: "/products",
  list: true,
  retrieve: { response: Product },
  create: { body: ProductCreate },
  update: true,
  patch: true,
  delete: true,
  dependsOn: { categoryId: categories },
});

function setup(data: DataSource = schemaData(), seed = 11) {
  const app = createApp();
  const config = defineConfig({
    platforms: {
      admin: {
        baseUrl: "http://store.test",
        prefix: "/api/v1",
        auth: auth.login({
          path: "/auth/login",
          credentials: { email: env("ADMIN_EMAIL"), password: env.secret("ADMIN_PASSWORD") },
        }),
        errors: errorAdapters.drf,
        response: { unwrap: "data", keys: "camel" },
        requestKeys: "snake",
      },
    },
    data,
  });
  const resolved = resolveConfig(config, {
    env: { ADMIN_EMAIL: DEMO_USERS.admin.email, ADMIN_PASSWORD: DEMO_USERS.admin.password },
  });
  const transport = fetchTransport({ fetch: (request) => Promise.resolve(app.fetch(request)) });
  const run = createRunContext({ runId: "data1", workerIndex: 0, seed });
  const session = createSession(resolved, { categories, products }, { transport, run });
  return { app, session };
}

describe("schemaData() in the config", () => {
  it("creates records with no `sample`, dependencies included, and cleans them up", async () => {
    const { app, session } = setup();
    const count = () => app.store.products.size + app.store.categories.size;
    const before = count();
    const test = session.test({ id: "products › creates" });
    const product = await test.create(products);
    expect(Product.safeParse(product).success).toBe(true);
    expect(product.sku).toMatch(/^SP-DATA1-W0-\d+$/);
    const category = app.store.categories.get(product.categoryId);
    expect(category?.name).toMatch(/^sp-data1-w0-\d+-category$/);
    expect(test.describeReplay()).toBe(
      "Replay with SPECTARUM_SEED=11:\n  - products.categoryId: generated categories\n  - products: generated",
    );
    await test.close();
    expect(count()).toBe(before);
  });

  it("gives a test the same data on every run of the same seed, whatever ran before", async () => {
    const values = async (seed: number, warmUp: boolean) => {
      const { session } = setup(schemaData(), seed);
      if (warmUp) await session.test({ id: "another test" }).build(products, { categoryId: 1 });
      const { body } = await session.test({ id: "products › creates" }).build(products, {
        categoryId: 1,
      });
      const { sku: _sku, ...rest } = body; // unique values count up across the run
      return rest;
    };
    expect(await values(11, false)).toEqual(await values(11, true));
    expect(await values(11, false)).not.toEqual(await values(12, false));
  });

  it("lets `sample`, `dependsOn` and overrides win, and never generates what they set", async () => {
    const generatedFields: string[][] = [];
    const data = schemaData();
    const spy: DataSource = {
      generate(schema, context) {
        generatedFields.push([...context.omit]);
        return data.generate(schema, context);
      },
    };
    const { session } = setup(spy);
    const withSample = defineResource({
      ...products,
      // A pattern the generator cannot follow: the sample covers it, so it is never generated.
      create: { body: ProductCreate.extend({ code: z.string().regex(/^(a)\1$/) }) },
      sample: () => ({ code: "aa", price: 5 }),
    });
    const { body } = await session.test().build(withSample, { stock: 3, categoryId: 9 });
    expect(body).toMatchObject({ code: "aa", price: 5, stock: 3, categoryId: 9 });
    expect(typeof body.name).toBe("string");
    expect(generatedFields).toEqual([["code", "price", "categoryId", "stock"]]);
  });

  it("is checked when the config is resolved", () => {
    expect(() =>
      resolveConfig(
        { platforms: { admin: { baseUrl: "http://x.test" } }, data: {} as DataSource },
        { env: {} },
      ),
    ).toThrow(
      new ConfigError([
        {
          path: "data",
          message:
            "expected a data source, such as `schemaData()` from @spectarum/data, or `false`",
        },
      ]),
    );
  });

  it("says what to do when a dependency has neither a sample nor a create schema", async () => {
    const { session } = setup();
    const bare = defineResource({ platform: "admin", path: "/categories", create: true });
    const needsBare = defineResource({ ...products, dependsOn: { categoryId: bare } });
    await expect(session.test().create(needsBare)).rejects.toThrow(
      "products.categoryId: cannot create categories because it has no `sample` and no `create: { body }`. Give categories a `sample`, or pass `categoryId` yourself.",
    );
  });
});

describe("files from a schema", () => {
  const image = defineAction(categories, "image", {
    endpoint: "POST /:id/image",
    body: z.object({ image: z.file().mime(["image/png", "image/jpeg"]) }),
    response: Category.extend({ imageUrl: z.string().nullable() }),
  });

  it("uploads a generated file to the demo's multipart endpoint", async () => {
    const { session } = setup();
    const test = session.test({ id: "categories › image" });
    const category = await test.create(categories);
    const body = generate(image.body, { seed: 1 }) as { image: File };
    const uploaded = await test.call(image, { id: category.id, body }, { expect: 200 });
    expect(uploaded.request.body).toMatch(
      /^multipart: image=@spectarum-[0-9a-f]{6}\.png \(image\/png, \d+ bytes\)$/,
    );
    expect(uploaded.body.imageUrl).toBe(`/media/categories/${category.id}/${body.image.name}`);

    const rejected = await test.call(image, {
      id: category.id,
      body: { image: makeFile("text", random(1)) },
    });
    expect(rejected.status).toBe(422);
    expect(rejected.error?.fields[0]?.message).toMatch(/^Upload a valid image/);
    await test.close();
  });
});
