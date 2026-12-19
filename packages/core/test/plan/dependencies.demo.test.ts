import { createApp } from "@spectarum-examples/demo-api";
import { DEMO_USERS } from "@spectarum-examples/demo-api/credentials";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  type CaseResult,
  createSession,
  defineAction,
  defineResource,
  fetchTransport,
  type Resource,
  resolveConfig,
  runPlan,
  self,
} from "../../src/index.js";
import { createRunContext, planCases } from "../../src/internal.js";
import { Category, CategoryCreate, config, Product, ProductCreate } from "../resources/fixtures.js";
import { crudSuite } from "./named.js";

const categories = defineResource({
  platform: "admin",
  path: "/categories",
  list: { endpoint: "GET /all" },
  retrieve: { response: Category },
  create: { body: CategoryCreate },
  delete: true,
  sample: ({ unique }) => ({ name: unique("category") }),
});
const products = defineResource({
  platform: "admin",
  path: "/products",
  list: { endpoint: "GET /all" },
  retrieve: { response: Product },
  create: { body: ProductCreate },
  update: true,
  patch: { body: z.object({ name: z.string() }) },
  delete: true,
  dependsOn: { categoryId: categories },
  sample: ({ unique }) => ({ name: unique("lamp"), sku: unique().toUpperCase(), price: 10 }),
});
const profiles = defineResource({
  platform: "admin",
  path: "/pricing-profiles",
  list: true,
  retrieve: { response: z.object({ id: z.number(), name: z.string() }) },
  create: { body: z.object({ name: z.string().min(1) }) },
  delete: true,
  sample: ({ unique }) => ({ name: unique("profile") }),
});
const Detail = z.object({
  id: z.number(),
  profileId: z.number(),
  productId: z.number(),
  price: z.number(),
});
/** A price for every product in every profile: no create, and a parent in the path. */
const details = defineResource({
  platform: "admin",
  path: "/pricing-profiles/:profileId/details",
  list: { response: Detail },
  retrieve: { response: Detail },
  update: { body: z.object({ price: z.number().min(0) }) },
  dependsOn: { profileId: profiles.existing({ orCreate: true }), id: self.existing() },
});

function setup() {
  const app = createApp();
  const resolved = resolveConfig(config, {
    env: { ADMIN_EMAIL: DEMO_USERS.admin.email, ADMIN_PASSWORD: DEMO_USERS.admin.password },
  });
  const requests: string[] = [];
  const transport = fetchTransport({
    fetch: async (request) => {
      const url = new URL(request.url);
      const body = request.method === "GET" ? "" : ` ${await request.clone().text()}`;
      const response = await app.fetch(request);
      if (!url.pathname.endsWith("/auth/login")) {
        requests.push(`${request.method} ${url.pathname} ${response.status}${body}`);
      }
      return response;
    },
  });
  const run = createRunContext({ runId: "deps1", workerIndex: 0 });
  const session = createSession(
    resolved,
    { categories, products, profiles, details },
    { transport, run },
  );
  const counts = () => [
    app.store.categories.size,
    app.store.products.size,
    app.store.pricingProfiles.size,
  ];
  const sent = (prefix: string) => requests.filter((line) => line.startsWith(prefix));
  return { session, counts, requests, sent };
}

function failures(results: readonly CaseResult[]): string[] {
  return results
    .filter((result) => result.status === "failed")
    .map((result) => `${result.id}: ${(result.error as Error).message}`);
}

describe("dependsOn on an operation", () => {
  it("adds to the resource's, and wins over it for the same key", async () => {
    const { session, counts, sent } = setup();
    const before = counts();
    const picky = defineResource({
      ...products,
      update: { dependsOn: { categoryId: categories.existing() } },
    });
    const results = await runPlan(
      crudSuite(picky, { update: { invalid: false, notFound: false } }),
      session,
    );
    expect(failures(results)).toEqual([]);
    // One category for the product to change; the change itself picks a seeded one.
    expect(sent("POST /api/v1/categories")).toHaveLength(1);
    const put = sent("PUT /api/v1/products/")[0] ?? "";
    expect(JSON.parse(put.slice(put.indexOf("{"))).category_id).toBeLessThanOrEqual(3);
    expect(counts()).toEqual(before);
  });

  it("drops a key with `false`", async () => {
    const { session, sent } = setup();
    const own = defineResource({
      ...products,
      sample: ({ unique }) => ({
        name: unique("lamp"),
        sku: unique().toUpperCase(),
        price: 10,
        categoryId: 1,
      }),
      create: { body: ProductCreate, dependsOn: { categoryId: false } },
    });
    const results = await runPlan(crudSuite(own, { create: { invalid: false } }), session);
    expect(failures(results)).toEqual([]);
    expect(sent("POST /api/v1/categories")).toEqual([]);
  });

  it("fills a key only for the operations that use it", async () => {
    const { session, sent } = setup();
    // patch's body has no categoryId: only the product to patch needs a category.
    const results = await runPlan(
      crudSuite(products, { patch: { invalid: false, notFound: false } }),
      session,
    );
    expect(failures(results)).toEqual([]);
    expect(sent("POST /api/v1/categories")).toHaveLength(1);
    expect(sent("PATCH /api/v1/products/")[0]).not.toContain("category_id");
  });

  it("infers unknown-reference cases from each operation's own keys", () => {
    const { dependsOn: _dependsOn, ...withoutDependencies } = products;
    const plain = defineResource(withoutDependencies);
    const picky = defineResource({
      ...plain,
      update: { body: ProductCreate, dependsOn: { categoryId: categories.existing() } },
    });
    const ids = planCases(crudSuite(picky, { create: true, update: true })).map((c) => c.id);
    expect(ids).toContain("products/update/rejects-unknown-categoryid");
    expect(ids).not.toContain("products/create/rejects-unknown-categoryid");
  });
});

describe("the `id` key", () => {
  it("picks a row under a parent picked from the parent's list: a nested resource with no create", async () => {
    const { session, counts, sent } = setup();
    const before = counts();
    const plan = crudSuite(details, {
      retrieve: true,
      list: true,
      update: { change: { price: 12.5 } },
    });
    expect(planCases(plan).map((c) => c.id)).toEqual([
      "details/retrieve/returns-the-record",
      "details/retrieve/answers-404-for-a-missing-record",
      "details/list/includes-the-record",
      "details/update/replaces-the-record",
      "details/update/rejects-missing-price",
      "details/update/rejects-price-of-minus-1",
      "details/update/answers-404-for-a-missing-record",
    ]);
    const results = await runPlan(plan, session);
    expect(failures(results)).toEqual([]);
    // Nothing made: a seeded profile, then one of its rows.
    expect(sent("POST")).toEqual([]);
    expect(sent("GET /api/v1/pricing-profiles/list 200").length).toBeGreaterThan(0);
    expect(sent("PUT /api/v1/pricing-profiles/")[0]).toMatch(/details\/\d+ 200 {"price":12.5}$/);
    expect(counts()).toEqual(before);
  });

  it("creates the record to work on when no existing one matches and orCreate is set", async () => {
    const { session, counts, sent } = setup();
    const before = counts();
    const nowhere = { name: "no product has this name" };
    const retrieveOnly = {
      create: false,
      list: false,
      table: false,
      update: false,
      patch: false,
      delete: false,
      retrieve: { notFound: false },
    } as const;
    const made = defineResource({
      ...products,
      retrieve: { dependsOn: { id: self.existing({ where: nowhere, orCreate: true }) } },
    });
    let results = await runPlan(crudSuite(made, retrieveOnly), session);
    expect(failures(results)).toEqual([]);
    expect(sent("POST /api/v1/products").length).toBeGreaterThan(0);
    expect(counts()).toEqual(before);

    // Without orCreate the pick's own reason fails the case.
    const strict = defineResource({
      ...products,
      retrieve: { dependsOn: { id: self.existing({ where: nowhere }) } },
    });
    results = await runPlan(crudSuite(strict, retrieveOnly), setup().session);
    expect(failures(results)[0]).toMatch(/no existing products where name = /);
  });

  it("will not delete a record no test made unless told to", async () => {
    const { session } = setup();
    const risky = defineResource({ ...products, delete: { dependsOn: { id: self.existing() } } });
    const results = await runPlan(crudSuite(risky, { delete: { notFound: false } }), session);
    expect(failures(results)).toEqual([
      "products/delete/removes-the-record: delete on products: `id: self.existing()` would delete a record no test made. Give it `allowDelete: true` if that is what you mean.",
    ]);
  });

  it("will not delete a record an `id` function found, only one it created", async () => {
    const { session, counts } = setup();
    const before = counts();
    const found = defineResource({
      ...products,
      delete: { dependsOn: { id: async ({ existing }) => (await existing(products)).id } },
    });
    let results = await runPlan(crudSuite(found, { delete: { notFound: false } }), session);
    expect(failures(results)).toEqual([
      expect.stringMatching(
        /^products\/delete\/removes-the-record: delete on products: the `id` function gave products \d+, which it did not create/,
      ),
    ]);
    // Created in the function, through any resource on the same endpoint: deleted.
    const made = defineResource({
      ...products,
      delete: { dependsOn: { id: async ({ create }) => (await create(products)).id } },
    });
    results = await runPlan(crudSuite(made, { delete: { notFound: false } }), session);
    expect(failures(results)).toEqual([]);
    expect(counts()).toEqual(before);
  });

  it("deletes a record no test made when the resource's or the suite's delete allows it", async () => {
    const pickFirst = { id: async () => 1 };
    const sentDelete = async (resource: Resource, settings: object) => {
      const { session, sent } = setup();
      const results = await runPlan(
        crudSuite(resource, { delete: { notFound: false, ...settings } } as never),
        session,
      );
      return { failed: failures(results), deletes: sent("DELETE /api/v1/products/") };
    };
    const allowed = defineResource({
      ...products,
      delete: { allowDelete: true, dependsOn: pickFirst },
    });
    expect((await sentDelete(allowed, {})).deletes).toEqual([
      expect.stringMatching(/^DELETE \/api\/v1\/products\/1 /),
    ]);
    const bySuite = await sentDelete(products, { dependsOn: pickFirst, allowDelete: true });
    expect(bySuite.deletes).toEqual([expect.stringMatching(/^DELETE \/api\/v1\/products\/1 /)]);
  });

  it("names an unknown key on an operation, a flow or an action", () => {
    expect(() => crudSuite(products, { retrieve: { dependOn: {} } as never })).toThrow(
      "crudSuite(products).retrieve: unknown option `dependOn`: did you mean `dependsOn`? Known: ",
    );
    expect(() =>
      crudSuite(products, { flows: { paid: { run: () => {}, depends: {} } } } as never),
    ).toThrow('crudSuite(products).flows["paid"]: unknown option `depends`');
    expect(() =>
      defineAction(products, "publish", { endpoint: "POST /:id/publish", expects: 200 } as never),
    ).toThrow("publish on /products: unknown option `expects`: did you mean `expect`?");
    expect(() =>
      defineAction(products, "publish", {
        endpoint: "POST /:id/publish",
        tests: { once: { run: () => {}, target: "existing" } },
      } as never),
    ).toThrow('publish on /products: test "once": unknown option `target`');
  });
});

describe("actions", () => {
  it("run an invalid case on the record its `dependsOn` gives", async () => {
    const { session, sent } = setup();
    const archive = defineAction(products, "archive", { endpoint: "POST /:id/archive" });
    const advance = defineAction(products, "publish", { endpoint: "POST /:id/publish" });
    const publish = defineAction(products, "publish", {
      endpoint: "POST /:id/publish",
      invalid: [
        {
          title: "refuses an archived product",
          dependsOn: {
            id: async ({ create, call }) => {
              const product = await create(products);
              await call(advance, { id: product.id }, { expect: 200 });
              await call(archive, { id: product.id }, { expect: 200 });
              return product.id;
            },
          },
          expect: { status: 409 },
        },
      ],
    });
    const results = await runPlan(crudSuite(products, { actions: [publish] }), session);
    expect(failures(results)).toEqual([]);
    expect(results.map((result) => result.id)).toEqual([
      "products/actions/publish/refuses-an-archived-product",
    ]);
    expect(sent("POST /api/v1/products/").map((line) => line.split(" ").slice(0, 3))).toEqual([
      ["POST", expect.stringMatching(/\/publish$/), "200"],
      ["POST", expect.stringMatching(/\/archive$/), "200"],
      ["POST", expect.stringMatching(/\/publish$/), "409"],
    ]);
  });
});

describe("dependsOn functions", () => {
  it("can name a nested resource's parent", async () => {
    const { session, sent } = setup();
    const priced = defineResource({
      ...details,
      dependsOn: async ({ existing }) => ({ profileId: (await existing(profiles)).id }),
      update: {
        body: z.object({ price: z.number().min(0) }),
        dependsOn: { id: self.existing() },
      },
      sample: () => ({ price: 5 }),
    });
    const results = await runPlan(
      crudSuite(priced, { update: { invalid: false, notFound: false } }),
      session,
    );
    expect(failures(results)).toEqual([]);
    expect(sent("PUT /api/v1/pricing-profiles/")).toEqual([
      expect.stringMatching(
        /^PUT \/api\/v1\/pricing-profiles\/\d+\/details\/\d+ 200 \{"price":5\}$/,
      ),
    ]);
  });

  it("cannot give `id`, which is not a field to send", async () => {
    const { session, sent } = setup();
    const confused = defineResource({
      ...products,
      dependsOn: async ({ create }) => ({ categoryId: (await create(categories)).id, id: 7 }),
    });
    const results = await runPlan(crudSuite(confused, { create: { invalid: false } }), session);
    expect(failures(results)[0]).toMatch(
      /its `dependsOn` function returned `id`, which says which record a test works on/,
    );
    expect(sent("POST /api/v1/products")).toEqual([]);
  });

  it("layer with a case's map, which keeps its meaning: shared() is made once", async () => {
    const { session, sent } = setup();
    const shared = { categoryId: categories.shared() };
    const results = await runPlan(
      crudSuite(products, {
        create: {
          dependsOn: async () => ({}),
          invalid: {
            only: [
              { title: "rejects a blank name", data: { name: "" }, dependsOn: shared, expect: {} },
              { title: "rejects a blank sku", data: { sku: "" }, dependsOn: shared, expect: {} },
            ],
          },
          valid: false,
        },
      }),
      session,
    );
    expect(failures(results)).toEqual([]);
    expect(sent("POST /api/v1/categories")).toHaveLength(1);
  });
});
