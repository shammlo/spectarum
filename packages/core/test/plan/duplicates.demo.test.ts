import { createApp } from "@spectarum-examples/demo-api";
import { DEMO_USERS } from "@spectarum-examples/demo-api/credentials";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  type CaseResult,
  createSession,
  defineResource,
  duplicate,
  fetchTransport,
  resolveConfig,
  runPlan,
  type Transport,
} from "../../src/index.js";
import { createRunContext, planCases } from "../../src/internal.js";
import { Category, config } from "../resources/fixtures.js";
import { crudSuite } from "./named.js";

const Body = z.object({ name: z.string().meta({ unique: true }) });
const conflict = { status: 409, message: /already in use/ };

// An API that answers a duplicate with a 409 and a message, naming no field.
const categories = defineResource({
  platform: "admin",
  path: "/categories",
  retrieve: { response: Category },
  sample: ({ unique }) => ({ name: unique("Category") }),
  create: { body: Body, negative: { duplicates: { expect: conflict } } },
  patch: { body: Body, negative: { duplicates: { expect: conflict } } },
  update: {
    body: Body,
    negative: false,
    invalid: [
      {
        // `self` is this resource: a case on it can make another of its records.
        title: "rejects the name of another category",
        data: async ({ create, self }) => ({ name: (await create(self)).name }),
        expect: conflict,
      },
    ],
  },
  delete: true,
});

function setup() {
  const app = createApp();
  const inner = fetchTransport({ fetch: (request) => Promise.resolve(app.fetch(request)) });
  const transport: Transport = {
    async send(request) {
      const response = await inner.send(request);
      if (!response.body.includes("already exists")) return response;
      return { ...response, status: 409, body: JSON.stringify({ detail: "Name already in use" }) };
    },
  };
  const resolved = resolveConfig(config, {
    env: { ADMIN_EMAIL: DEMO_USERS.admin.email, ADMIN_PASSWORD: DEMO_USERS.admin.password },
  });
  const run = createRunContext({ runId: "dupes1", workerIndex: 0 });
  return createSession(resolved, { categories }, { transport, run });
}

const failures = (results: readonly CaseResult[]) =>
  results
    .filter((result) => result.status === "failed")
    .map((result) => `${result.id}: ${(result.error as Error).message.split("\n")[0]}`);

describe("duplicates an API reports without a field", () => {
  it("generated cases take the expectation `negative.duplicates` states, on create and patch", async () => {
    const plan = crudSuite(categories, {
      create: { valid: false },
      patch: { valid: false, notFound: false },
    });
    expect(planCases(plan).map((c) => c.id)).toEqual([
      "categories/create/rejects-missing-name",
      "categories/create/rejects-duplicate-name",
      "categories/patch/rejects-duplicate-name",
    ]);
    expect(failures(await runPlan(plan, setup()))).toEqual([]);
  });

  it("a resource's case makes another of its records through `self`", async () => {
    const plan = crudSuite(categories, { update: { valid: false, notFound: false } });
    expect(planCases(plan).map((c) => c.id)).toEqual([
      "categories/update/rejects-the-name-of-another-category",
    ]);
    expect(failures(await runPlan(plan, setup()))).toEqual([]);
  });

  it("a written duplicate case still copies its field when `expect` names none", async () => {
    const plan = crudSuite(categories, {
      update: {
        valid: false,
        notFound: false,
        invalid: { only: [{ ...duplicate("name"), expect: conflict }] },
      },
    });
    expect(failures(await runPlan(plan, setup()))).toEqual([]);
  });
});

describe("a value unique within a parent", () => {
  const groups = defineResource({
    platform: "admin",
    path: "/categories",
    retrieve: { response: Category },
    create: { body: Body },
    sample: ({ unique }) => ({ name: unique("group") }),
    delete: true,
  });
  const Item = z.object({
    name: z.string(),
    // Unique within its category only: a duplicate must be made in the target's category.
    sku: z.string().meta({ unique: { scope: "categoryId" } }),
    price: z.number(),
    categoryId: z.number(),
  });
  const items = defineResource({
    platform: "admin",
    path: "/products",
    retrieve: { response: Item.extend({ id: z.number() }) },
    create: { body: Item, negative: false },
    patch: { body: Item.partial() },
    delete: true,
    dependsOn: { categoryId: groups },
    sample: ({ unique }) => ({ name: unique("item"), sku: unique().toUpperCase(), price: 5 }),
  });

  it("copies the value from a record that shares the scope's fields", async () => {
    const app = createApp();
    const created: Record<string, unknown>[] = [];
    const patched: Record<string, unknown>[] = [];
    const inner = fetchTransport({ fetch: (request) => Promise.resolve(app.fetch(request)) });
    const transport: Transport = {
      async send(request) {
        if (request.method === "POST" && request.url.endsWith("/products")) {
          created.push(JSON.parse(String(request.body)) as Record<string, unknown>);
        }
        if (request.method === "PATCH") {
          patched.push(JSON.parse(String(request.body)) as Record<string, unknown>);
        }
        return inner.send(request);
      },
    };
    const resolved = resolveConfig(config, {
      env: { ADMIN_EMAIL: DEMO_USERS.admin.email, ADMIN_PASSWORD: DEMO_USERS.admin.password },
    });
    const run = createRunContext({ runId: "scope1", workerIndex: 0 });
    const session = createSession(resolved, { groups, items }, { transport, run });
    const plan = crudSuite(items, { patch: { valid: false, notFound: false } });
    expect(planCases(plan).map((c) => c.id)).toContain("products/patch/rejects-duplicate-sku");
    const results = await runPlan(plan, session);
    expect(failures(results)).toEqual([]);
    // The duplicate case runs first: its target, then the record whose sku it copies.
    const [target, other] = created;
    expect(other?.category_id ?? other?.categoryId).toBe(target?.category_id ?? target?.categoryId);
    // The patch body takes the scope's field, so the duplicate is sent with it.
    const sent = patched[0];
    expect(Object.keys(sent ?? {}).sort()).toEqual(["category_id", "sku"]);
    expect(sent?.category_id).toBe(target?.category_id ?? target?.categoryId);
  });
});
