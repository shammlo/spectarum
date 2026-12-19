import { createApp } from "@spectarum-examples/demo-api";
import { DEMO_USERS } from "@spectarum-examples/demo-api/credentials";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  createSession,
  DependencyError,
  defineConfig,
  defineResource,
  fetchTransport,
  resolveConfig,
  SpectarumAssertionError,
} from "../../src/index.js";
import { createRunContext } from "../../src/internal.js";
import { rejection } from "../http/rejection.js";
import { Category, CategoryCreate, config, Product, ProductCreate } from "../resources/fixtures.js";

const categories = defineResource({
  platform: "admin",
  path: "/categories",
  list: true,
  retrieve: { response: Category },
  create: { body: CategoryCreate },
  update: true,
  patch: true,
  delete: true,
  sample: ({ unique }) => ({ name: unique("category") }),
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
  sample: ({ unique }) => ({ name: unique("lamp"), sku: unique().toUpperCase(), price: 49.9 }),
});

const productsInSharedCategory = defineResource({
  ...products,
  dependsOn: { categoryId: categories.shared() },
});

function setup() {
  const app = createApp();
  const resolved = resolveConfig(config, {
    env: { ADMIN_EMAIL: DEMO_USERS.admin.email, ADMIN_PASSWORD: DEMO_USERS.admin.password },
  });
  const transport = fetchTransport({ fetch: (request) => Promise.resolve(app.fetch(request)) });
  const run = createRunContext({ runId: "deps1", workerIndex: 0 });
  const session = createSession(resolved, { categories, products }, { transport, run });
  const counts = () => ({
    categories: app.store.categories.size,
    products: app.store.products.size,
  });
  return { app, session, counts };
}

describe("create() with dependsOn", () => {
  it("creates the dependency first, sends its id, and deletes both after the test", async () => {
    const { app, session, counts } = setup();
    const before = counts();
    const test = session.test();

    const product = await test.create(products, { price: 10 });
    expect(product).toMatchObject({ price: 10, status: "draft" });
    expect(product.name).toMatch(/^sp-deps1-w0-\d+-lamp$/);
    expect(app.store.categories.get(product.categoryId)?.name).toMatch(/-category$/);
    expect(counts()).toEqual({
      categories: before.categories + 1,
      products: before.products + 1,
    });

    const report = await test.close();
    expect(report.results.map((r) => r.label)).toEqual([
      `products ${product.id}`,
      `categories ${product.categoryId}`,
    ]);
    expect(report.ok).toBe(true);
    expect(counts()).toEqual(before);
  });

  it("creates nothing for a dependency field passed by the test", async () => {
    const { session, counts } = setup();
    const before = counts();
    const test = session.test();
    const category = await test.create(categories);
    await test.create(products, { categoryId: category.id });
    await test.create(products, { categoryId: category.id });
    expect(counts().categories).toBe(before.categories + 1);
    await test.close();
    expect(counts()).toEqual(before);
  });

  it("build() returns the payload with dependencies created, without creating the record", async () => {
    const { session, counts } = setup();
    const before = counts();
    const test = session.test();
    const { body, params, dependencies } = await test.build(products, { name: "" });
    expect(body).toMatchObject({ name: "", price: 49.9, categoryId: expect.any(Number) });
    expect(params).toEqual({});
    expect(dependencies).toEqual({ categoryId: { resource: categories, id: body.categoryId } });
    expect(counts()).toEqual({ ...before, categories: before.categories + 1 });

    await test.api.products.create(body, { expect: 422 });
    await test.close();
    expect(counts()).toEqual(before);
  });

  it("builds from a sample when the body has a field JSON Schema cannot describe", async () => {
    const { session } = setup();
    const dated = defineResource({
      ...products,
      create: { body: ProductCreate.extend({ availableFrom: z.date().optional() }) },
    });
    const test = session.test();
    const { body } = await test.build(dated);
    // The body cannot be read, so every key is filled, as with any open body.
    expect(body).toMatchObject({ name: expect.any(String), categoryId: expect.any(Number) });
    await test.close();
  });

  it("deletes a record created another way once a client adopts it", async () => {
    const { session, counts } = setup();
    const before = counts();
    const test = session.test();
    // As a form in a browser would: a raw request the ledger does not see.
    const raw = await test.api
      .platform("admin")
      .post<{ id: number }>("/categories", { name: test.run.unique("adopted") }, { expect: 201 });
    expect(counts().categories).toBe(before.categories + 1);
    test.client(categories).adopt(raw.body.id, raw.body);
    const report = await test.close();
    expect(report.results.map((r) => [r.label, r.outcome])).toEqual([
      [`categories ${raw.body.id}`, "deleted"],
    ]);
    expect(counts()).toEqual(before);
  });

  it("fails with the response when the record itself is rejected", async () => {
    const { session, counts } = setup();
    const before = counts();
    const test = session.test();
    const error = await rejection(
      test.create(products, { sku: "bad sku" }),
      SpectarumAssertionError,
    );
    expect(error.message).toContain("Could not create products.");
    expect(error.message).toContain("422 Unprocessable Content");
    expect(error.message).toContain("sku");
    await test.close();
    expect(counts()).toEqual(before);
  });
});

describe("shared() dependencies", () => {
  it("creates one per worker, reused by tests and deleted when the session closes", async () => {
    const { session, counts } = setup();
    const before = counts();

    const first = session.test();
    const second = session.test();
    const [a, b] = await Promise.all([
      first.create(productsInSharedCategory),
      second.create(productsInSharedCategory),
    ]);
    expect(a.categoryId).toBe(b.categoryId);
    expect(counts().categories).toBe(before.categories + 1);

    const report = await first.close();
    expect(report.results.map((r) => r.label)).toEqual([`products ${a.id}`]);
    await second.close();
    expect(counts()).toEqual({ ...before, categories: before.categories + 1 });

    const final = await session.close();
    expect(final.results.map((r) => r.label)).toEqual([`categories ${a.categoryId}`]);
    expect(counts()).toEqual(before);
  });
});

describe("dependency errors", () => {
  it("says which field needs what, and how to fix it, when a dependency has no sample", async () => {
    const { session } = setup();
    const bare = defineResource({ platform: "admin", path: "/categories", create: true });
    const needsBare = defineResource({ ...products, dependsOn: { categoryId: bare } });
    const error = await rejection(session.test().create(needsBare), DependencyError);
    expect(error.message).toBe(
      "products.categoryId: cannot create categories because it has no `sample`. Give categories a `sample`, or pass `categoryId` yourself.",
    );
  });

  it("reports why a dependency was rejected, and cleans up what was created", async () => {
    const { session, counts } = setup();
    const before = counts();
    const invalid = defineResource({ ...categories, sample: () => ({ name: "" }) });
    // `otherId` is made while `categoryId` fails; it must be cleaned up too. The body names it,
    // or it would not be filled at all.
    const needsInvalid = defineResource({
      ...products,
      create: { body: ProductCreate.extend({ otherId: z.int().optional() }) },
      dependsOn: { categoryId: invalid, otherId: categories },
    });
    const test = session.test();
    const error = await rejection(test.create(needsInvalid), DependencyError);
    expect(error.message).toMatch(
      /^products\.categoryId: could not create categories\. POST http:\/\/store\.test\/api\/v1\/categories → 422 Unprocessable Content/,
    );
    expect(error.message).toContain("\n  - name: ");
    expect(error.chain).toEqual(["products.categoryId"]);
    await test.close();
    expect(counts()).toEqual(before);
  });

  it("detects circular dependencies", async () => {
    const { session } = setup();
    const dependsOn: Record<string, unknown> = {};
    const a = defineResource({
      platform: "admin",
      path: "/a",
      create: true,
      sample: () => ({}),
      dependsOn: dependsOn as never,
    });
    const b = defineResource({
      platform: "admin",
      path: "/b",
      create: true,
      sample: () => ({}),
      dependsOn: { aId: a },
    });
    dependsOn.bId = b;
    const error = await rejection(session.test().create(a), DependencyError);
    expect(error.message).toBe("Circular dependency: a → b → a.");
  });
});

describe("path parameter dependencies", () => {
  it("fills the path from a dependency whose key is a path parameter", async () => {
    const seen: string[] = [];
    let next = 1;
    const transport = fetchTransport({
      fetch: async (request) => {
        const url = new URL(request.url);
        seen.push(`${request.method} ${url.pathname}`);
        return Response.json({ id: next++ }, { status: request.method === "POST" ? 201 : 204 });
      },
    });
    const resolved = resolveConfig(
      defineConfig({ platforms: { admin: { baseUrl: "http://nested.test" } } }),
    );
    const orders = defineResource({
      platform: "admin",
      path: "/orders",
      create: true,
      delete: true,
      sample: () => ({}),
    });
    const items = defineResource({
      platform: "admin",
      path: "/orders/:orderId/items",
      create: true,
      delete: true,
      sample: () => ({ quantity: 1 }),
      dependsOn: { orderId: orders },
    });
    const session = createSession(resolved, { orders, items }, { transport });
    const test = session.test();
    await test.create(items);
    await test.close();
    expect(seen).toEqual([
      "POST /orders",
      "POST /orders/1/items",
      "DELETE /orders/1/items/2",
      "DELETE /orders/1",
    ]);
  });
});

describe("build() and client() options", () => {
  it("replaces the resource's dependsOn for one payload", async () => {
    const { session, counts } = setup();
    const test = session.test();
    const before = counts();
    const { body } = await test.build(
      products,
      {},
      { dependsOn: { categoryId: categories.existing() } },
    );
    expect(counts()).toEqual(before); // picked, not created
    expect(test.picks.map((pick) => pick.field)).toEqual(["products.categoryId"]);
    expect(body.categoryId).toBe(test.picks[0]?.id);
    await test.close();
  });

  it("gives a typed, tracked client for a resource, and names missing path parameters", async () => {
    const { session, counts } = setup();
    const test = session.test();
    const before = counts();
    const created = await test
      .client(categories)
      .create({ name: test.run.unique("c") }, { expect: 201 });
    expect(created.body.name).toMatch(/-c$/);
    expect((await test.close()).count("deleted")).toBe(1);
    expect(counts()).toEqual(before);

    const items = defineResource({ platform: "admin", path: "/orders/:orderId/items" });
    expect(() => session.test().client(items)).toThrow(
      "items needs `orderId` to build /orders/:orderId/items.",
    );
  });
});
