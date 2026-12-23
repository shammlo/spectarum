import { createApp } from "@spectarum-examples/demo-api";
import { DEMO_USERS } from "@spectarum-examples/demo-api/credentials";
import { describe, expect, it } from "vitest";
import { createSession, defineResource, fetchTransport, resolveConfig } from "../../src/index.js";
import { createRunContext } from "../../src/internal.js";
import { categories, config, orders, pay, products } from "../resources/fixtures.js";

function setup(options: { cleanup?: boolean; products?: typeof products } = {}) {
  const app = createApp();
  const resolved = resolveConfig(
    { ...config, ...(options.cleanup !== undefined && { cleanup: options.cleanup }) },
    { env: { ADMIN_EMAIL: DEMO_USERS.admin.email, ADMIN_PASSWORD: DEMO_USERS.admin.password } },
  );
  const transport = fetchTransport({ fetch: (request) => Promise.resolve(app.fetch(request)) });
  const run = createRunContext({ runId: "test1", workerIndex: 0 });
  const resources = { categories, products: options.products ?? products, orders };
  const session = createSession(resolved, resources, { transport, run });
  const counts = () => ({
    categories: app.store.categories.size,
    products: app.store.products.size,
    orders: app.store.orders.size,
  });
  return { session, counts };
}

describe("Session", () => {
  it("deletes what a test created, children before parents", async () => {
    const { session, counts } = setup();
    const before = counts();
    const test = session.test();

    const category = await test.api.categories.create(
      { name: test.run.unique("category") },
      { expect: 201 },
    );
    await test.api.products.create(
      {
        name: test.run.unique("lamp"),
        sku: test.run.unique().toUpperCase(),
        price: 49.9,
        categoryId: category.body.id,
      },
      { expect: 201 },
    );
    expect(counts().products).toBe(before.products + 1);

    // The category still has a product, so deleting it first would be refused (409).
    const report = await test.close();
    expect(report.ok).toBe(true);
    expect(report.results.map((r) => r.outcome)).toEqual(["deleted", "deleted"]);
    expect(report.results[0]?.label).toMatch(/^products \d+$/);
    expect(counts()).toEqual(before);
  });

  it("keeps everything with cleanup: false in the config, and reports it", async () => {
    const { session, counts } = setup({ cleanup: false });
    const before = counts();
    const test = session.test();
    const category = await test.api.categories.create({ name: test.run.unique() }, { expect: 201 });
    await test.api.products.create(
      {
        name: test.run.unique(),
        sku: test.run.unique().toUpperCase(),
        price: 1,
        categoryId: category.body.id,
      },
      { expect: 201 },
    );
    const report = await test.close();
    expect(report.ok).toBe(true);
    expect(report.results.map((r) => r.outcome)).toEqual(["kept", "kept"]);
    expect(String(report)).toBe("Cleanup: 0 deleted, 2 kept");
    expect(counts()).toEqual({
      ...before,
      categories: before.categories + 1,
      products: before.products + 1,
    });
    expect(() => resolveConfig({ ...config, cleanup: "no" as never }, { env: {} })).toThrow(
      /cleanup/,
    );
  });

  it("keeps a resource's records with cleanup: false on it, and still deletes the rest", async () => {
    const { session, counts } = setup({
      products: defineResource({ ...products, cleanup: false }) as unknown as typeof products,
    });
    const before = counts();
    const test = session.test();
    const category = await test.api.categories.create({ name: test.run.unique() }, { expect: 201 });
    await test.api.products.create(
      {
        name: test.run.unique(),
        sku: test.run.unique().toUpperCase(),
        price: 1,
        categoryId: category.body.id,
      },
      { expect: 201 },
    );
    await test.api.categories.create({ name: test.run.unique() }, { expect: 201 });
    const report = await test.close();
    // The kept product still holds its category, which the API then refuses to delete.
    expect(report.results.map((r) => [r.label.split(" ")[0], r.outcome])).toEqual([
      ["categories", "deleted"],
      ["products", "kept"],
      ["categories", "left-behind"],
    ]);
    expect(counts().products).toBe(before.products + 1);
  });

  it("lets a record's cleanup call another platform, by its client or an action of it", async () => {
    const { session, counts } = setup({
      products: defineResource({
        ...products,
        // Stands for a platform that cannot delete its records: another one does.
        cleanup: async ({ id, platform, call }) => {
          const { status } = await call(pay, { id: 999_999 });
          expect(status).toBe(404);
          return platform("admin").delete(`/products/${id}`);
        },
      }) as unknown as typeof products,
    });
    const before = counts();
    const own = session.test();
    const category = await own.api.categories.create({ name: own.run.unique() }, { expect: 201 });
    await own.api.products.create(
      {
        name: own.run.unique(),
        sku: own.run.unique().toUpperCase(),
        price: 1,
        categoryId: category.body.id,
      },
      { expect: 201 },
    );
    const report = await own.close();
    expect(report.results.map(({ outcome }) => outcome)).toEqual(["deleted", "deleted"]);
    expect(counts()).toEqual(before);
  });

  it("takes records the test deleted itself off the ledger", async () => {
    const { session, counts } = setup();
    const before = counts();
    const test = session.test();
    const created = await test.api.categories.create({ name: test.run.unique() }, { expect: 201 });
    await test.api.categories.delete(created.body.id, { expect: 204 });

    const report = await test.close();
    expect(report.results).toEqual([]);
    expect(counts()).toEqual(before);
  });

  it("does not track failed creates", async () => {
    const { session } = setup();
    const test = session.test();
    await test.api.categories.create({ name: "" }, { expect: 422 });
    expect((await test.close()).results).toEqual([]);
  });

  it("reports a record the API refuses to delete instead of hiding it", async () => {
    const { session, counts } = setup();
    const test = session.test();
    const product = (await session.api.products.list()).body.find((p) => p.status === "published");
    if (!product) throw new Error("seed data has no published product");
    const order = await test.api.orders.create(
      { items: [{ productId: product.id, quantity: 1 }] },
      { expect: 201 },
    );
    await test.call(pay, { id: order.body.id }, { expect: 200 });

    const report = await test.close();
    expect(report.ok).toBe(false);
    expect(report.leftBehind).toEqual([
      expect.objectContaining({
        label: `orders ${order.body.id}`,
        status: 409,
        reason: expect.stringContaining("409 Conflict: Paid orders cannot be deleted"),
      }),
    ]);
    expect(counts().orders).toBeGreaterThan(0);
  });

  it("sweeps tests that never closed (a crash) and worker records at close()", async () => {
    const { session, counts } = setup();
    const before = counts();

    const shared = await session.api.categories.create(
      { name: session.run.unique("shared") },
      { expect: 201 },
    );
    const crashed = session.test();
    await crashed.api.products.create(
      {
        name: crashed.run.unique(),
        sku: crashed.run.unique().toUpperCase(),
        price: 1,
        categoryId: shared.body.id,
      },
      { expect: 201 },
    );

    const report = await session.close();
    expect(report.ok).toBe(true);
    expect(report.count("deleted")).toBe(2);
    expect(counts()).toEqual(before);
    expect(() => session.test()).toThrow("This session is closed.");
    expect((await session.close()).results).toEqual([]);
  });

  it("runs custom cleanup registered by the test", async () => {
    const { session } = setup();
    const test = session.test();
    let removed = false;
    test.cleanup({
      label: "feature flag",
      remove: async () => {
        removed = true;
      },
    });
    const report = await test.close();
    expect(removed).toBe(true);
    expect(report.results).toEqual([{ label: "feature flag", outcome: "deleted" }]);
    expect(await test.close()).toBe(report);
  });
});
