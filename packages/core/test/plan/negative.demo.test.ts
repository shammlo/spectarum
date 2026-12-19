import { createApp } from "@spectarum-examples/demo-api";
import { DEMO_USERS } from "@spectarum-examples/demo-api/credentials";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  createSession,
  defineResource,
  duplicate,
  fetchTransport,
  invalidCases,
  negativeCases,
  resolveConfig,
  runPlan,
} from "../../src/index.js";
import { createRunContext } from "../../src/internal.js";
import { Category, CategoryCreate, config, Product } from "../resources/fixtures.js";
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
/** What the demo API accepts for a product, said with zod. */
const ProductCreate = z.object({
  name: z.string().min(1).max(150),
  sku: z.string().regex(/^[A-Z0-9][A-Z0-9-]{2,31}$/),
  price: z.number().min(0),
  stock: z.int().min(0).optional(),
  status: z.enum(["draft", "published", "archived"]).optional(),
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
  sample: ({ unique }) => ({ name: unique("lamp"), sku: unique().toUpperCase(), price: 49.9 }),
});

describe("negativeCases on the demo API", () => {
  it("each derived case is rejected for the reason it expects", async () => {
    const app = createApp();
    const resolved = resolveConfig(config, {
      env: { ADMIN_EMAIL: DEMO_USERS.admin.email, ADMIN_PASSWORD: DEMO_USERS.admin.password },
    });
    const transport = fetchTransport({ fetch: (request) => Promise.resolve(app.fetch(request)) });
    const run = createRunContext({ runId: "neg1", workerIndex: 0, seed: 3 });
    const session = createSession(resolved, { categories, products }, { transport, run });
    const before = [app.store.categories.size, app.store.products.size];

    const createInvalid = invalidCases(products, [
      ...negativeCases(products, { expect: { status: 422 } }),
      duplicate("sku"),
    ]);
    const results = await runPlan(
      crudSuite(products, { create: { valid: false, invalid: createInvalid } }),
      session,
    );
    expect(
      results.filter((r) => r.status !== "passed").map((r) => `${r.id}: ${String(r.error)}`),
    ).toEqual([]);
    expect(results.map((r) => r.titlePath.at(-1))).toEqual([
      "rejects missing name",
      "rejects blank name",
      "rejects name of 151 characters",
      "rejects missing sku",
      'rejects sku of "!!!"',
      "rejects missing price",
      "rejects price of -1",
      "rejects stock of -1",
      'rejects status of "not-a-status"',
      "rejects missing categoryId",
      "rejects unknown categoryId",
      "rejects duplicate sku",
    ]);
    await session.close();
    expect([app.store.categories.size, app.store.products.size]).toEqual(before);
  });
});
