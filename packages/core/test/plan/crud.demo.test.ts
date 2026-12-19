import { createApp } from "@spectarum-examples/demo-api";
import { DEMO_USERS } from "@spectarum-examples/demo-api/credentials";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  blank,
  type CaseResult,
  type CrudSuiteOptions,
  createSession,
  defineAction,
  defineFlows,
  defineResource,
  duplicate,
  fetchTransport,
  crudSuite as fullSuite,
  invalid,
  invalidCases,
  missing,
  OPERATIONS,
  type Resource,
  resolveConfig,
  runPlan,
  self,
  tooLong,
  tooSmall,
  unknownReference,
} from "../../src/index.js";
import { createRunContext, planCases } from "../../src/internal.js";
import { Category, CategoryCreate, config, Product, ProductCreate } from "../resources/fixtures.js";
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
  sample: ({ unique }) => ({ name: unique("lamp"), sku: unique().toUpperCase(), price: 49.9 }),
});

/** Products with a data table instead of the list: an API has the two at different endpoints. */
const { list: _list, ...tableProducts } = products;

const resources = { categories, products };
type ProductsDef = typeof products extends Resource<infer TDef> ? TDef : never;

function setup() {
  const app = createApp();
  const resolved = resolveConfig(config, {
    env: { ADMIN_EMAIL: DEMO_USERS.admin.email, ADMIN_PASSWORD: DEMO_USERS.admin.password },
  });
  const transport = fetchTransport({ fetch: (request) => Promise.resolve(app.fetch(request)) });
  const run = createRunContext({ runId: "crud1", workerIndex: 0, seed: 5 });
  const session = createSession(resolved, resources, { transport, run });
  const counts = () => [app.store.categories.size, app.store.products.size];
  return { app, session, counts };
}

function failures(results: readonly CaseResult[]): string[] {
  return results
    .filter((result) => result.status === "failed")
    .map((result) => `${result.id}: ${(result.error as Error).message}`);
}

const byName = (record: { name: string }) => ({ search: record.name });

describe("crudSuite", () => {
  it("generates cases only for the operations named", () => {
    const ids = (options: CrudSuiteOptions<ProductsDef>) =>
      planCases(crudSuite(products, options)).map((planned) => planned.id);
    // Create's body rules give its invalid cases without asking, and so does `dependsOn`.
    const fromRules = [
      "products/create/rejects-missing-name",
      "products/create/rejects-missing-sku",
      "products/create/rejects-missing-price",
      "products/create/rejects-missing-categoryid",
      "products/create/rejects-unknown-categoryid",
    ];
    expect(ids({ create: true })).toEqual(["products/create/creates-a-record", ...fromRules]);
    expect(ids({ delete: true, create: { invalid: false } })).toEqual([
      "products/create/creates-a-record",
      "products/delete/removes-the-record",
      "products/delete/answers-404-for-a-missing-record",
    ]);
    // A list adds to the generated cases; one with the title of a generated case replaces it.
    const written = { title: "rejects a long name", data: { name: "x".repeat(200) }, expect: {} };
    expect(ids({ create: { valid: false, invalid: [written] } })).toEqual([
      ...fromRules,
      "products/create/rejects-a-long-name",
    ]);
    const stricter = { ...written, title: "rejects missing name", expect: { status: 422 } };
    const replaced = planCases(
      crudSuite(products, { create: { valid: false, invalid: [stricter] } }),
    );
    expect(replaced.map((planned) => planned.id)).toEqual([
      ...fromRules.slice(1),
      "products/create/rejects-missing-name",
    ]);
    // `only` replaces the resource's cases; the happy path stays unless `valid: false`.
    expect(ids({ create: { invalid: { only: [missing("name")] } } })).toEqual([
      "products/create/creates-a-record",
      "products/create/rejects-missing-name",
    ]);
    expect(
      ids({
        create: { valid: false, invalid: { only: [missing("name")] } },
        update: { notFound: false },
      }),
    ).toEqual(["products/create/rejects-missing-name", "products/update/replaces-the-record"]);
    const readOnly = defineResource({ platform: "admin", path: "/products", list: true });
    expect(() => crudSuite(readOnly, { create: true } as never)).toThrow(
      'crudSuite(products): the resource has no "create" (it has list). Add `create` to it to test it.',
    );
  });

  it("passes every happy path against the demo API and leaves nothing behind", async () => {
    const { session, counts } = setup();
    const before = counts();
    const plan = crudSuite(products, {
      create: true,
      retrieve: true,
      list: { query: byName },
      update: true,
      patch: true,
      delete: true,
    });
    const results = await runPlan(plan, session);
    // 6 happy paths, 5 invalid creates, and 4 requests for a record that does not exist.
    expect(results).toHaveLength(15);
    expect(failures(results)).toEqual([]);
    expect(results.filter((r) => !r.cleanup?.ok).map((r) => `${r.id}\n${r.cleanup}`)).toEqual([]);
    expect(counts()).toEqual(before);
  });

  it("lets each operation override the defaults", async () => {
    const { app, session, counts } = setup();
    const before = counts();
    const seeded = [...app.store.categories.values()][0];
    const sent: unknown[] = [];

    const plan = crudSuite(products, {
      title: "Products",
      create: {
        invalid: false,
        valid: [
          { title: "creates a free product", data: { price: 0 } },
          {
            title: "creates in an existing category",
            dependsOn: { categoryId: categories.existing() },
          },
        ],
      },
      retrieve: {
        dependsOn: {
          id: async ({ create }) => {
            const product = await create(products, { price: 5 });
            sent.push(product.price);
            return product;
          },
        },
      },
      update: { dependsOn: { categoryId: categories.existing() } },
      patch: { change: (_context, record) => ({ name: `${record.name}-renamed` }) },
      delete: { dependsOn: { id: self }, gone: 404 },
    });

    const ids = planCases(plan).map((planned) => planned.id);
    expect(ids).toEqual([
      "products/create/creates-a-free-product",
      "products/create/creates-in-an-existing-category",
      "products/retrieve/returns-the-record",
      "products/retrieve/answers-404-for-a-missing-record",
      "products/update/replaces-the-record",
      "products/update/answers-404-for-a-missing-record",
      "products/patch/changes-the-record",
      "products/patch/answers-404-for-a-missing-record",
      "products/delete/removes-the-record",
      "products/delete/answers-404-for-a-missing-record",
    ]);

    const results = await runPlan(plan, session);
    expect(failures(results)).toEqual([]);
    expect(sent).toEqual([5]);
    const picked = results.flatMap((result) => result.picks);
    expect(picked.map((pick) => pick.field)).toEqual([
      "products.categoryId",
      "products.categoryId",
    ]);
    expect(seeded).toBeDefined();
    expect(counts()).toEqual(before);
  });

  it("fails a case whose record the API did not store", async () => {
    const { app, session } = setup();
    const results = await runPlan(
      crudSuite(products, {
        update: {
          notFound: false,
          change: (_context, record) => {
            app.store.products.delete(record.id);
            return { name: "gone" };
          },
        },
      }),
      session,
    );
    expect(results.map((result) => result.status)).toEqual(["failed"]);
    expect(String(results[0]?.error)).toMatch(/404/);
  });

  it("explains a missing record in a list", async () => {
    const { session } = setup();
    const results = await runPlan(
      crudSuite(products, {
        list: { query: () => ({ search: "no-such-product" }) },
      }),
      session,
    );
    expect(String(results[0]?.error)).toMatch(/is not in the list \(0 row\(s\) returned\)/);
  });

  it("runs invalid cases and checks the error kind on each field", async () => {
    const { session, counts } = setup();
    const before = counts();
    const createInvalid = invalidCases(products, [
      {
        id: "PROD-IV-POST-02",
        title: "rejects an empty body",
        data: {},
        defaults: false,
        expect: {
          status: 422,
          errors: { name: "required", sku: "required", price: "required", categoryId: "required" },
        },
      },
      missing("name"),
      blank("name"),
      tooLong("name", 151),
      tooSmall("price", -1),
      invalid("sku", "bad sku", "invalid_format", {
        expect: { errors: { sku: { message: /SKU must be/ } } },
      }),
      duplicate("sku"),
    ]);
    const plan = crudSuite(products, {
      create: { valid: false, invalid: { only: createInvalid } },
      update: {
        valid: false,
        notFound: false,
        invalid: { only: [blank("name"), duplicate("sku")] },
      },
      patch: { valid: false, notFound: false, invalid: { only: [tooSmall("price", -5)] } },
    });
    expect(planCases(plan).map((planned) => planned.id)).toEqual([
      "products/create/rejects-an-empty-body-prod-iv-post-02",
      "products/create/rejects-missing-name",
      "products/create/rejects-blank-name",
      "products/create/rejects-name-of-151-characters",
      "products/create/rejects-price-of-minus-1",
      "products/create/rejects-sku-of-bad-sku",
      "products/create/rejects-duplicate-sku",
      "products/update/rejects-blank-name",
      "products/update/rejects-duplicate-sku",
      "products/patch/rejects-price-of-minus-5",
    ]);

    const results = await runPlan(plan, session);
    expect(failures(results)).toEqual([]);
    expect(counts()).toEqual(before);
  });

  it("fails an invalid case the API accepts, with its message, and cleans up the record", async () => {
    const { session, counts } = setup();
    const before = counts();
    const results = await runPlan(
      crudSuite(products, {
        create: {
          invalid: [
            {
              title: "rejects a price over a million",
              data: { price: 2_000_000 },
              expect: { errors: { price: "too_large" } },
              message: "Should not create a product priced over a million.",
            },
          ],
        },
      }),
      session,
    );
    expect(failures(results)).toHaveLength(1);
    expect(failures(results)[0]).toContain(
      "Should not create a product priced over a million. Expected a 4xx error, got 201.",
    );
    expect(failures(results)[0]).toContain("Reproduce:");
    expect(counts()).toEqual(before);
  });

  it("runs an action's own tests, each on a record of its own", async () => {
    const { session, counts } = setup();
    const before = counts();
    const seen: string[] = [];
    const publish = defineAction(products, "publish", {
      endpoint: "POST /:id/publish",
      response: Product,
      tests: {
        "publishes a draft": async ({ send, client, assert, record: product }) => {
          const published = await send({}, { expect: 200 });
          assert.equal(published.body.status, "published");
          const stored = await client(products).retrieve(product.id, { expect: 200 });
          assert.equal(stored.body.status, "published");
          seen.push(product.status);
        },
        "publishes an existing product again": {
          dependsOn: { id: self.existing() },
          tags: ["slow"],
          run: async ({ call, record: product }) => {
            await call(publish, { id: product.id }, { expect: [200, 409] });
            seen.push(`picked ${product.id}`);
          },
        },
      },
    });
    const results = await runPlan(crudSuite(products, { actions: [publish] }), session);
    expect(results.map((result) => result.id)).toEqual([
      "products/actions/publish/publishes-a-draft",
      "products/actions/publish/publishes-an-existing-product-again",
    ]);
    expect(failures(results)).toEqual([]);
    expect(seen[0]).toBe("draft");
    expect(seen[1]).toMatch(/^picked \d+$/);
    expect(counts()).toEqual(before);
  });

  it("generates an action's invalid cases from its body, and sends a valid one otherwise", async () => {
    const { session, counts } = setup();
    const before = counts();
    const restock = defineAction(products, "restock", {
      endpoint: "PATCH /:id",
      body: z.object({ stock: z.int().min(0).max(1000) }),
      sample: () => ({ stock: 7 }),
      invalid: [
        { title: "rejects stock of text", data: { stock: "many" }, expect: { status: 422 } },
      ],
      tests: {
        "sets the stock": async ({ send, assert }) => {
          const response = await send();
          assert.equal(response.status, 200);
          assert.equal((response.body as { stock: number }).stock, 7);
        },
      },
    });
    const plan = crudSuite(products, { actions: [restock], unauthenticated: true });
    expect(planCases(plan).map((planned) => planned.id)).toEqual([
      "products/actions/restock/sets-the-stock",
      "products/actions/restock/rejects-missing-stock",
      "products/actions/restock/rejects-stock-of-minus-1",
      "products/actions/restock/rejects-stock-of-1001",
      "products/actions/restock/rejects-stock-of-text",
      "products/unauthenticated/rejects-restock-without-credentials",
    ]);
    const results = await runPlan(plan, session);
    // The demo API sets no maximum on stock, and a PATCH may leave it out: both are accepted.
    expect(failures(results).map((failure) => failure.split(":")[0])).toEqual([
      "products/actions/restock/rejects-missing-stock",
      "products/actions/restock/rejects-stock-of-1001",
    ]);
    expect(counts()).toEqual(before);
  });

  it("runs flows on a record of their own", async () => {
    const { session, counts } = setup();
    const before = counts();
    const statuses: string[] = [];
    const flows = defineFlows(products, {
      "publishes, then archives": async ({ http }, record) => {
        await http("admin").post(`/products/${record.id}/publish`, undefined, { expect: 200 });
        const archived = await http("admin").post(`/products/${record.id}/archive`, undefined, {
          expect: 200,
        });
        statuses.push(JSON.stringify(archived.body));
      },
      "reads an existing product": {
        dependsOn: { id: self.existing() },
        tags: ["slow"],
        run: (_context, record) => {
          statuses.push(`picked ${record.id}`);
        },
      },
    });
    const results = await runPlan(crudSuite(products, { flows }), session);
    expect(results.map((result) => result.id)).toEqual([
      "products/flows/publishes-then-archives",
      "products/flows/reads-an-existing-product",
    ]);
    expect(failures(results)).toEqual([]);
    expect(statuses[0]).toMatch(/archived/i);
    expect(counts()).toEqual(before);
    expect(() => crudSuite(products, { actions: { publish: () => {} } } as never)).toThrow(
      "crudSuite(products): `actions` is a list of actions from `defineAction`: `actions: [publish, archive]`.",
    );
  });

  it("rejects references to records that do not exist", async () => {
    const { session, counts } = setup();
    const before = counts();
    const shared = invalidCases([unknownReference("categoryId")]);
    const results = await runPlan(
      crudSuite(products, {
        create: { invalid: { only: shared } },
        update: { invalid: { only: shared }, notFound: false },
      }),
      session,
    );
    expect(results.map((result) => result.id)).toEqual([
      "products/create/creates-a-record",
      "products/create/rejects-unknown-categoryid",
      "products/update/replaces-the-record",
      "products/update/rejects-unknown-categoryid",
    ]);
    expect(failures(results)).toEqual([]);
    expect(counts()).toEqual(before);
  });

  it("checks every named operation rejects requests without credentials", async () => {
    const { session, counts } = setup();
    const before = counts();
    const plan = crudSuite(products, {
      create: true,
      retrieve: true,
      list: true,
      update: true,
      patch: true,
      delete: true,
      unauthenticated: true,
    });
    const results = await runPlan(plan, session, { grep: /unauthenticated/ });
    expect(results.map((result) => result.id)).toEqual([
      "products/unauthenticated/rejects-create-without-credentials",
      "products/unauthenticated/rejects-retrieve-without-credentials",
      "products/unauthenticated/rejects-list-without-credentials",
      "products/unauthenticated/rejects-update-without-credentials",
      "products/unauthenticated/rejects-patch-without-credentials",
      "products/unauthenticated/rejects-delete-without-credentials",
    ]);
    expect(failures(results)).toEqual([]);
    expect(counts()).toEqual(before);
  });

  it("fails an unauthenticated case whose status differs, naming the request", async () => {
    const { session } = setup();
    const results = await runPlan(
      crudSuite(products, { unauthenticated: { operations: ["list"], status: 403 } }),
      session,
    );
    expect(results.map((result) => result.id)).toEqual([
      "products/unauthenticated/rejects-list-without-credentials",
    ]);
    expect(String(results[0]?.error)).toMatch(/403/);
    expect(String(results[0]?.error)).toMatch(/401/);
  });

  it("checks the search, filters, ordering and pagination the resource states", async () => {
    const { session, counts } = setup();
    const before = counts();
    const listed = defineResource({
      ...tableProducts,
      table: {
        search: ["name", "sku"],
        filters: { status: "choices", category_id: "id" },
        ordering: ["price", "name", "created_at"],
        defaultOrdering: "id",
        pagination: true,
        rejects: { status: [404, 422] },
      },
    });
    const plan = crudSuite(listed, { table: true });
    expect(planCases(plan).map((planned) => planned.id)).toEqual([
      "products/table/includes-the-record",
      "products/table/searches-by-name",
      "products/table/searches-by-sku",
      "products/table/filters-by-status",
      "products/table/filters-by-category-id",
      "products/table/orders-by-price-both-ways",
      "products/table/orders-by-name-both-ways",
      "products/table/orders-by-created-at-both-ways",
      "products/table/is-ordered-by-id-without-an-ordering",
      "products/table/pages-through-results",
      "products/table/rejects-ordering-by-an-unknown-field",
      "products/table/rejects-a-page-past-the-end",
      "products/table/rejects-a-filter-value-of-the-wrong-type",
      "products/table/combines-search-filters-and-ordering",
    ]);
    const results = await runPlan(plan, session);
    expect(failures(results)).toEqual([]);
    expect(counts()).toEqual(before);

    const only = (list: object) =>
      planCases(crudSuite(listed, { table: list } as never)).map((planned) =>
        planned.titlePath.at(-1),
      );
    expect(only({ checks: ["search", "pagination"] })).toEqual([
      "searches by name",
      "searches by sku",
      "pages through results",
    ]);
    expect(only({ except: ["search", "filters", "ordering", "rejects"], valid: false })).toEqual([
      "is ordered by id without an ordering",
      "pages through results",
      "combines search, filters and ordering",
    ]);
    const plain = defineResource({ ...tableProducts, table: true });
    expect(() => crudSuite(plain, { table: { checks: ["search"] } })).toThrow(
      'crudSuite(products): the list check "search" needs `search` fields on the resource\'s `table`.',
    );
  });

  it("checks what a list states, as it does a table's", async () => {
    const { session, counts } = setup();
    const before = counts();
    // A lighter list that has search and pages of its own.
    const searchable = defineResource({
      ...products,
      list: { search: ["name"], ordering: ["name"], pagination: true },
    });
    const plan = crudSuite(searchable, {
      create: false,
      retrieve: false,
      update: false,
      patch: false,
      delete: false,
      list: true,
    });
    expect(planCases(plan).map((planned) => planned.id)).toEqual([
      "products/list/includes-the-record",
      "products/list/searches-by-name",
      "products/list/orders-by-name-both-ways",
      "products/list/pages-through-results",
      "products/list/combines-search-filters-and-ordering",
    ]);
    const results = await runPlan(plan, session);
    expect(failures(results)).toEqual([]);
    expect(counts()).toEqual(before);
    expect(() => crudSuite(products, { list: { checks: ["search"] } })).toThrow(
      'crudSuite(products): the list check "search" needs `search` fields on the resource\'s `list`.',
    );
  });

  it("names unknown options instead of ignoring them", () => {
    // In plain JavaScript, or behind a cast, a mistyped or misplaced key would leave tests out.
    expect(() => crudSuite(products, { permision: true } as never)).toThrow(
      "crudSuite(products): unknown option `permision`: did you mean `permissions`?",
    );
    expect(() => crudSuite(products, { table: { search: ["name"] } } as never)).toThrow(
      "crudSuite(products).table: unknown option `search`: what a list or table can do is declared on the resource",
    );
    expect(() => crudSuite(products, { create: { invalid: { onyl: [] } } } as never)).toThrow(
      "crudSuite(products).create.invalid: unknown option `onyl`: did you mean `only`?",
    );
    expect(() => crudSuite(products, { create: { invalid: {} } } as never)).toThrow(
      "crudSuite(products).create.invalid: give a list of cases, `false`, or `{ only: [...] }`.",
    );
  });

  it("reads what the list can do from its meta document", async () => {
    const { session, counts } = setup();
    const before = counts();
    const described = defineResource({
      ...tableProducts,
      table: { meta: "/meta", pagination: true },
    });
    const plan = crudSuite(described, { table: { except: ["pagination"] } });
    expect(planCases(plan).map((planned) => planned.titlePath.at(-1))).toEqual([
      "includes the record",
      "searches by each search field",
      "filters by each filter",
      "orders by each field, both ways",
      "is ordered as its meta says without an ordering",
      "combines search, filters and ordering",
    ]);
    const results = await runPlan(plan, session);
    expect(failures(results)).toEqual([]);
    const steps = results.find((r) => r.titlePath.at(-1) === "filters by each filter")?.steps ?? [];
    expect(steps.map((step) => step.title)).toContain("read the list meta of products");
    expect(steps.map((step) => step.title)).toContain("table products where status = published");
    expect(counts()).toEqual(before);
  });

  it("reads the meta from any endpoint and format, through `read`", async () => {
    // An API that answers OPTIONS with its own shape: the demo's meta, renamed.
    const app = createApp();
    const fetch = async (request: Request) => {
      if (request.method !== "OPTIONS") return app.fetch(request);
      const url = new URL(request.url);
      const meta = await app.fetch(
        new Request(`${url.origin}${url.pathname}/meta`, { headers: request.headers }),
      );
      const doc = ((await meta.json()) as { data: Record<string, unknown> }).data;
      return Response.json({ sortFields: doc.ordering, searchable: doc.search });
    };
    const resolved = resolveConfig(config, {
      env: { ADMIN_EMAIL: DEMO_USERS.admin.email, ADMIN_PASSWORD: DEMO_USERS.admin.password },
    });
    const transport = fetchTransport({ fetch: (request) => fetch(request) });
    const run = createRunContext({ runId: "crud2", workerIndex: 0, seed: 5 });
    const session = createSession(resolved, resources, { transport, run });
    const described = defineResource({
      ...tableProducts,
      table: {
        meta: {
          endpoint: "OPTIONS /",
          read: (body) => {
            const { sortFields, searchable } = body as Record<string, string[]>;
            return { ordering: sortFields, search: searchable };
          },
        },
      },
    });
    const plan = crudSuite(described, { table: { checks: ["search", "ordering"] } });
    const results = await runPlan(plan, session);
    expect(failures(results)).toEqual([]);
    const steps = results.flatMap((r) => r.steps.map((step) => step.title));
    expect(steps).toContain("read the list meta of products");
    expect(steps.some((title) => title.startsWith("table products ordered by"))).toBe(true);
  });

  it("fails a filter the API ignores, showing a row that does not match", async () => {
    const { session } = setup();
    const ignored = defineResource({
      ...tableProducts,
      table: { filters: { colour: { kind: "exact", field: "status" }, status: "exact" } },
    });
    const results = await runPlan(crudSuite(ignored, { table: { checks: ["filters"] } }), session);
    expect(results.map((result) => result.status)).toEqual(["failed", "passed"]);
    expect(String(results[0]?.error)).toMatch(
      /Filtering products by colour = draft returned \d+ row\(s\) that do not match/,
    );
  });

  it("rejects operations the resource does not have, and a suite with nothing to test", () => {
    const readOnly = defineResource({
      platform: "admin",
      path: "/products",
      list: true,
      retrieve: { response: Product },
    });
    expect(() => crudSuite(readOnly, { delete: true })).toThrow(
      'crudSuite(products): the resource has no "delete" (it has retrieve, list). Add `delete` to it to test it.',
    );
    expect(() => crudSuite(readOnly, { list: false })).toThrow(
      "crudSuite(products) has nothing to test: the resource has no operations, or all are `false`.",
    );
  });
});

describe("case tags", () => {
  it("tags each generated case with what it proves, keeping the suite's own tags", () => {
    const publish = defineAction(products, "publish", {
      endpoint: "POST /:id/publish",
      tests: { "publishes a draft": async () => {} },
    });
    const planned = planCases(
      crudSuite(products, {
        create: { invalid: { only: [missing("name")] } },
        list: true,
        delete: true,
        actions: [publish],
        unauthenticated: { operations: ["delete"] },
        tags: ["smoke"],
      }),
    );
    const tagsOf = Object.fromEntries(planned.map((c) => [c.id, c.tags]));
    expect(tagsOf).toEqual({
      "products/create/creates-a-record": ["smoke", "happy"],
      "products/create/rejects-missing-name": ["smoke", "validation"],
      "products/list/includes-the-record": ["smoke", "happy"],
      "products/delete/removes-the-record": ["smoke", "happy"],
      "products/delete/answers-404-for-a-missing-record": ["smoke", "validation"],
      "products/actions/publish/publishes-a-draft": ["smoke", "happy"],
      "products/unauthenticated/rejects-delete-without-credentials": ["smoke", "access"],
    });
    // A smoke run picks one case per operation and action.
    expect(
      planCases(crudSuite(products, { create: true, delete: true }), { tags: ["happy"] }).map(
        (c) => c.id,
      ),
    ).toEqual(["products/create/creates-a-record", "products/delete/removes-the-record"]);
  });
});

describe("a resource without create", () => {
  const PriceRow = z.object({ id: z.number(), productId: z.number(), price: z.number() });
  const priceList = defineResource({
    platform: "admin",
    path: "/price-list",
    list: { response: PriceRow },
    retrieve: { response: PriceRow },
    update: { body: z.object({ price: z.number().min(0) }) },
  });

  it("works on the row its `id` finds, and cleans up what it made", async () => {
    const { session, counts } = setup();
    const before = counts();
    // A row for every product: create a product, then take the row that is its.
    const rows = defineResource({
      ...priceList,
      dependsOn: {
        id: async ({ create, find }) => find(self, { productId: (await create(products)).id }),
      },
    });
    const plan = fullSuite(rows, { update: { change: { price: 12.5 } } });
    expect(planCases(plan).map((c) => c.id)).toEqual([
      "price-list/retrieve/returns-the-record",
      "price-list/retrieve/answers-404-for-a-missing-record",
      "price-list/list/includes-the-record",
      "price-list/update/replaces-the-record",
      "price-list/update/rejects-missing-price",
      "price-list/update/rejects-price-of-minus-1",
      "price-list/update/answers-404-for-a-missing-record",
    ]);
    const results = await runPlan(plan, session);
    expect(failures(results)).toEqual([]);
    expect(counts()).toEqual(before);
  });

  it("will not change a record it did not make, and says how to get one", async () => {
    const { session } = setup();
    const results = await runPlan(
      fullSuite(priceList, {
        retrieve: false,
        list: false,
        update: { notFound: false, invalid: false },
      }),
      session,
    );
    expect(results.map((r) => r.status)).toEqual(["failed"]);
    expect(String(results[0]?.error)).toContain(
      'price-list has no "create", so its update tests have no record of their own to change. Say where one comes from with the `id` key of `dependsOn`',
    );
  });
});

describe("the plain list and the data table", () => {
  it("tests each on its own endpoint, and picks existing records from the plain list", async () => {
    const { session, counts } = setup();
    const before = counts();
    const Option = z.object({ id: z.number(), name: z.string() });
    const both = defineResource({
      ...products,
      list: { endpoint: "GET /all", response: Option },
      table: { search: ["name"], pagination: true },
    });
    const off = { create: false, retrieve: false, update: false, patch: false, delete: false };
    const plan = fullSuite(both, off);
    expect(planCases(plan).map((c) => c.id)).toEqual([
      "products/list/includes-the-record",
      "products/table/includes-the-record",
      "products/table/searches-by-name",
      "products/table/pages-through-results",
    ]);
    const results = await runPlan(plan, session);
    expect(failures(results)).toEqual([]);
    const urls = results.flatMap((r) => r.steps.map((s) => s.title));
    expect(urls.filter((t) => t.startsWith("list products"))).toEqual(["list products"]);

    expect(counts()).toEqual(before);

    // existing() picks from the plain list; with a query, from the table.
    const app = createApp();
    const paths: string[] = [];
    const transport = fetchTransport({
      fetch: (request) => {
        paths.push(new URL(request.url).pathname);
        return Promise.resolve(app.fetch(request));
      },
    });
    const resolved = resolveConfig(config, {
      env: { ADMIN_EMAIL: DEMO_USERS.admin.email, ADMIN_PASSWORD: DEMO_USERS.admin.password },
    });
    const scope = createSession(resolved, { products: both }, { transport }).test();
    await scope.existing(both);
    await scope.existing(both, { query: { search: "a" }, orCreate: true });
    expect(paths.filter((p) => p.startsWith("/api/v1/products"))).toEqual([
      "/api/v1/products/all",
      "/api/v1/products",
    ]);
    await scope.close();
  });
});

describe("crudSuite defaults", () => {
  const operationsIn = (options: CrudSuiteOptions<ProductsDef>) => [
    ...new Set(planCases(fullSuite(products, options)).map((c) => c.id.split("/")[1])),
  ];

  it("tests every operation the resource has, but those set to false", () => {
    expect(operationsIn({})).toEqual(["create", "retrieve", "list", "update", "patch", "delete"]);
    expect(operationsIn({ patch: false, delete: false })).toEqual([
      "create",
      "retrieve",
      "list",
      "update",
    ]);
  });

  it("generates update's cases when it states its own body, with duplicates and unknown ids", async () => {
    const { session, counts } = setup();
    const before = counts();
    const Body = ProductCreate.extend({ sku: z.string().meta({ unique: true }) });
    const strict = defineResource({ ...products, create: { body: Body }, update: { body: Body } });
    const only = { retrieve: false, list: false, patch: false, delete: false } as const;
    const plan = fullSuite(strict, {
      ...only,
      create: { valid: false },
      update: { valid: false, notFound: false },
    });
    const ids = planCases(plan).map((c) => c.id);
    for (const operation of ["create", "update"]) {
      expect(ids).toContain(`products/${operation}/rejects-missing-name`);
      expect(ids).toContain(`products/${operation}/rejects-duplicate-sku`);
      expect(ids).toContain(`products/${operation}/rejects-unknown-categoryid`);
    }
    expect(failures(await runPlan(plan, session))).toEqual([]);
    expect(counts()).toEqual(before);
    // Without a body of its own, update shares create's rules and its cases.
    const shared = fullSuite(products, { ...only, update: { valid: false, notFound: false } });
    expect(planCases(shared).filter((c) => c.id.includes("/update/"))).toEqual([]);
  });

  it("gives an action's tests one object, with the record, what created it and a sample", async () => {
    const { session } = setup();
    const seen: unknown[] = [];
    const publish = defineAction(products, "publish", {
      endpoint: "POST /:id/publish",
      tests: {
        "publishes a draft": async ({ send, record, createdWith, sample }) => {
          seen.push(record.sku === createdWith.sku, await sample());
          await send({}, { expect: 200 });
        },
      },
    });
    const results = await runPlan(
      fullSuite(products, {
        ...Object.fromEntries(OPERATIONS.map((o) => [o, false])),
        actions: [publish],
      }),
      session,
    );
    expect(failures(results)).toEqual([]);
    expect(seen).toEqual([true, {}]);
  });
});
