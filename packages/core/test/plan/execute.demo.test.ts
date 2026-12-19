import { createApp } from "@spectarum-examples/demo-api";
import { DEMO_USERS } from "@spectarum-examples/demo-api/credentials";
import { describe, expect, it } from "vitest";
import {
  CleanupError,
  createSession,
  defineResource,
  fetchTransport,
  resolveConfig,
  runPlan,
  SpectarumAssertionError,
  suite,
  testCase,
} from "../../src/index.js";
import { createRunContext, executeCase, planCases } from "../../src/internal.js";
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
const resources = { categories, products };

function setup() {
  const app = createApp();
  const resolved = resolveConfig(config, {
    env: { ADMIN_EMAIL: DEMO_USERS.admin.email, ADMIN_PASSWORD: DEMO_USERS.admin.password },
  });
  const transport = fetchTransport({ fetch: (request) => Promise.resolve(app.fetch(request)) });
  const run = createRunContext({ runId: "plan1", workerIndex: 0, seed: 3 });
  const session = createSession(resolved, resources, { transport, run });
  const counts = () => [app.store.categories.size, app.store.products.size];
  return { session, counts };
}

const plan = suite<typeof resources>("Products", [
  suite("create", [
    testCase("creates a valid record", async ({ create, api, assert, step }) => {
      const product = await step("create", () => create(products, { price: 10 }));
      await step("read it back", async () => {
        const read = await api.products.retrieve(product.id);
        assert.status(read, 200);
        assert.body(read, { price: 10, status: "draft" });
      });
    }),
    testCase("fails with the case title", async ({ create, api, assert }) => {
      const product = await create(products);
      assert.status(await api.products.retrieve(product.id), 404);
    }),
    testCase("collects soft failures", async ({ create, assert }) => {
      const product = await create(products, { price: 10 });
      assert.soft.equal(product.price, 11);
      assert.soft.equal(product.status, "published");
    }),
  ]),
  suite("delete", [testCase("removes the record", () => {})], { skip: "not yet" }),
]);

describe("runPlan against the demo API", () => {
  it("runs cases in order, records steps, and cleans up after each, even after failures", async () => {
    const { session, counts } = setup();
    const before = counts();
    const results = await runPlan(plan, session);

    expect(results.map((r) => [r.id, r.status])).toEqual([
      ["products/create/creates-a-valid-record", "passed"],
      ["products/create/fails-with-the-case-title", "failed"],
      ["products/create/collects-soft-failures", "failed"],
      ["products/delete/removes-the-record", "skipped"],
    ]);
    expect(results[0]?.steps.map((s) => [s.title, s.status])).toEqual([
      ["create", "passed"],
      ["read it back", "passed"],
    ]);
    for (const result of results.slice(0, 3)) {
      expect(result.cleanup?.ok).toBe(true);
      expect(result.cleanup?.count("deleted")).toBe(2);
    }
    expect(results[3]?.skipReason).toBe("not yet");
    expect(counts()).toEqual(before);

    const failure = results[1]?.error as SpectarumAssertionError;
    expect(failure).toBeInstanceOf(SpectarumAssertionError);
    expect(failure.message).toMatch(
      /^Products › create › fails with the case title\n\n {2}Expected 404 Not Found, got 200 OK\./,
    );

    const soft = results[2]?.error as SpectarumAssertionError;
    expect(soft.message).toMatch(
      /^Products › create › collects soft failures\n\n {2}2 assertions failed:/,
    );
  });

  it("names picked records in a failure so the run can be replayed", async () => {
    const { session } = setup();
    const picking = defineResource({
      ...products,
      dependsOn: { categoryId: categories.existing() },
    });
    const [planned] = planCases(
      suite("Picks", [
        testCase("fails", async ({ create, assert }) => {
          await create(picking);
          assert.ok(false, "deliberate");
        }),
      ]),
    );
    if (!planned) throw new Error("no case");
    const result = await executeCase(planned, session);
    expect(result.status).toBe("failed");
    expect((result.error as Error).message).toMatch(
      /\n\nReplay with SPECTARUM_SEED=3:\n {2}- products\.categoryId: picked categories \d+ \(\d of 3\), seed 3$/,
    );
  });

  it("fails a case that leaves records behind only with strictCleanup", async () => {
    const { session } = setup();
    const leaky = suite("Leaky", [
      testCase("leaves something", ({ cleanup }) => {
        cleanup({
          label: "feature flag",
          remove: async () => {
            throw new Error("flag service is down");
          },
        });
      }),
    ]);
    const [lenient] = await runPlan(leaky, session);
    expect(lenient?.status).toBe("passed");
    expect(lenient?.cleanup?.ok).toBe(false);

    const [strict] = await runPlan(leaky, session, { strictCleanup: true });
    expect(strict?.status).toBe("failed");
    expect(strict?.error).toBeInstanceOf(CleanupError);
  });

  it("uses the runner's step function when given one", async () => {
    const { session } = setup();
    const seen: string[] = [];
    const [result] = await runPlan(
      suite("Steps", [
        testCase("has steps", async ({ step }) => {
          await step("one", () => 1);
          await step("two", () => 2);
        }),
      ]),
      session,
      {
        step: (title, body) => {
          seen.push(title);
          return body();
        },
      },
    );
    expect(seen).toEqual(["one", "two"]);
    expect(result?.status).toBe("passed");
  });

  it("skips a case that needs what the runner does not give, and passes what it does", async () => {
    const { session } = setup();
    const seen: unknown[] = [];
    const browser = suite(
      "Browser",
      [testCase("uses the page", ({ fixtures }) => void seen.push(fixtures))],
      { needs: ["page"] },
    );
    const [planned] = planCases(browser);
    expect(planned?.needs).toEqual(["page"]);
    if (!planned) throw new Error("no case");

    const skipped = await executeCase(planned, session);
    expect(skipped).toMatchObject({
      status: "skipped",
      skipReason: "needs page, which this runner does not give",
    });
    expect(seen).toEqual([]);

    const page = { kind: "page" };
    const ran = await executeCase(planned, session, { fixtures: { page } as never });
    expect(ran.status).toBe("passed");
    expect(seen).toEqual([{ page }]);
  });

  it("runs a case with no session until it uses the API", async () => {
    const run = createRunContext({ runId: "nosession", workerIndex: 2 });
    const [quiet, calling] = planCases(
      suite("No session", [
        testCase("only uses the run", async ({ run, step }) => {
          await step("make a value", () => run.unique("x"));
        }),
        testCase("calls the API", async ({ api }) => {
          await api.platform("admin").get("/products");
        }),
      ]),
    );
    if (!quiet || !calling) throw new Error("no cases");

    const passed = await executeCase(quiet, undefined, { run });
    expect(passed).toMatchObject({ status: "passed", picks: [], generated: [] });
    expect(passed.cleanup).toBeUndefined();
    expect(passed.steps.map((s) => s.title)).toEqual(["make a value"]);

    const failed = await executeCase(calling, undefined, { run });
    expect(failed.status).toBe("failed");
    expect((failed.error as Error).message).toMatch(/Spectarum is not configured/);
  });
});
