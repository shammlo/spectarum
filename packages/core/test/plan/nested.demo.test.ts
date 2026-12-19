import { createApp } from "@spectarum-examples/demo-api";
import { DEMO_USERS } from "@spectarum-examples/demo-api/credentials";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  blank,
  type CaseResult,
  createSession,
  defineResource,
  fetchTransport,
  missing,
  resolveConfig,
  runPlan,
} from "../../src/index.js";
import { createRunContext, planCases } from "../../src/internal.js";
import {
  Category,
  CategoryCreate,
  config,
  Order,
  Product,
  ProductCreate,
} from "../resources/fixtures.js";
import { crudSuite } from "./named.js";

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
  sample: ({ unique }) => ({ name: unique("lamp"), sku: unique().toUpperCase(), price: 10 }),
});
const orders = defineResource({
  platform: "admin",
  path: "/orders",
  list: true,
  retrieve: { response: Order },
  create: true,
  delete: true,
  dependsOn: async ({ create, http }) => {
    const product = await create(products);
    await http("admin").post(`/products/${product.id}/publish`, undefined, { expect: 200 });
    return { items: [{ productId: product.id, quantity: 1 }] };
  },
});
const notes = defineResource({
  platform: "admin",
  path: "/orders/:orderId/notes",
  list: true,
  retrieve: { response: z.object({ id: z.number(), orderId: z.number(), text: z.string() }) },
  create: true,
  update: true,
  patch: true,
  delete: true,
  dependsOn: { orderId: orders },
  sample: ({ unique }) => ({ text: unique("note") }),
});

function setup() {
  const app = createApp();
  const resolved = resolveConfig(config, {
    env: { ADMIN_EMAIL: DEMO_USERS.admin.email, ADMIN_PASSWORD: DEMO_USERS.admin.password },
  });
  const transport = fetchTransport({ fetch: (request) => Promise.resolve(app.fetch(request)) });
  const run = createRunContext({ runId: "nest1", workerIndex: 0 });
  const session = createSession(
    resolved,
    { categories, products, orders, notes },
    { transport, run },
  );
  const counts = () => [
    app.store.categories.size,
    app.store.products.size,
    app.store.orders.size,
    app.store.orderNotes.size,
  ];
  return { session, counts };
}

function failures(results: readonly CaseResult[]): string[] {
  return results
    .filter((result) => result.status === "failed")
    .map((result) => `${result.id}: ${(result.error as Error).message}`);
}

describe("crudSuite on a nested resource", () => {
  it("fills the parent's id in the path for every case and cleans up the whole chain", async () => {
    const { session, counts } = setup();
    const before = counts();
    const plan = crudSuite(notes, {
      create: { invalid: [missing("text"), blank("text")], valid: [{ title: "adds a note" }] },
      retrieve: true,
      list: true,
      update: true,
      patch: { change: { text: "Shipped" } },
      delete: true,
      unauthenticated: { operations: ["create", "list", "delete"] },
    });
    expect(planCases(plan).map((planned) => planned.id)).toEqual([
      "notes/create/adds-a-note",
      "notes/create/rejects-missing-text",
      "notes/create/rejects-blank-text",
      "notes/retrieve/returns-the-record",
      // In the path of a parent that exists, so only the note is missing.
      "notes/retrieve/answers-404-for-a-missing-record",
      "notes/list/includes-the-record",
      "notes/update/replaces-the-record",
      "notes/update/answers-404-for-a-missing-record",
      "notes/patch/changes-the-record",
      "notes/patch/answers-404-for-a-missing-record",
      "notes/delete/removes-the-record",
      "notes/delete/answers-404-for-a-missing-record",
      "notes/unauthenticated/rejects-create-without-credentials",
      "notes/unauthenticated/rejects-list-without-credentials",
      "notes/unauthenticated/rejects-delete-without-credentials",
    ]);

    const results = await runPlan(plan, session);
    expect(failures(results)).toEqual([]);
    expect(results.filter((r) => !r.cleanup?.ok).map((r) => `${r.id}\n${r.cleanup}`)).toEqual([]);
    expect(counts()).toEqual(before);
  });

  it("reads the path's fields from the record an `id` function returns", async () => {
    const { session } = setup();
    const results = await runPlan(
      crudSuite(notes, {
        retrieve: { dependsOn: { id: async ({ create }) => create(notes) } },
        delete: { dependsOn: { id: async ({ create }) => create(notes) } },
      }),
      session,
    );
    expect(failures(results)).toEqual([]);
  });
});
