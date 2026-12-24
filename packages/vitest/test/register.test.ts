import {
  auth,
  crudSuite,
  defineConfig,
  defineResource,
  errorAdapters,
  fetchTransport,
  missing,
  suite,
  testCase,
} from "@spectarum/core";
import { createApp } from "@spectarum-examples/demo-api";
import { DEMO_USERS } from "@spectarum-examples/demo-api/credentials";
import { afterAll, expect } from "vitest";
import { z } from "zod";
import { configure, register, test } from "../src/index.js";

// The adapter's own tests: real suites against the demo API, in process.
const app = createApp();

const categories = defineResource({
  platform: "admin",
  path: "/categories",
  list: true,
  retrieve: { response: z.object({ id: z.number(), name: z.string() }) },
  create: { body: z.object({ name: z.string() }) },
  update: true,
  patch: true,
  delete: true,
  sample: ({ unique }) => ({ name: unique("category") }),
});

/** The requests the API refused for want of credentials. */
const refused: string[] = [];

configure({
  config: defineConfig({
    platforms: {
      admin: {
        baseUrl: "http://store.test",
        prefix: "/api/v1",
        auth: auth.login({ path: "/auth/login", credentials: DEMO_USERS.admin }),
        errors: errorAdapters.drf,
        response: { unwrap: "data", keys: "camel" },
      },
    },
    suites: { api: { unauthenticated: true } },
  }),
  resources: { categories },
  transport: fetchTransport({
    fetch: async (request) => {
      const response = await app.fetch(request);
      if (response.status === 401) refused.push(request.method);
      return response;
    },
  }),
});

const steps: string[] = [];

register([
  crudSuite(categories, {
    create: { invalid: [missing("name")] },
    retrieve: true,
    delete: true,
    tags: ["smoke"],
  }),
  suite(
    "Skipped",
    [
      testCase("never runs", () => {
        steps.push("skipped case ran");
      }),
    ],
    {
      skip: "not today",
    },
  ),
  testCase("runs steps", async ({ step, create }) => {
    await step("create", () => create(categories));
    steps.push("stepped");
  }),
]);

test("hand-written tests get the same fixtures", async ({ scope, create, session }) => {
  const category = await create(categories);
  const res = await scope.client(categories).retrieve(category.id, { expect: 200 });
  expect(res.body.name).toBe(category.name);
  expect(session.run.workerIndex).toBeGreaterThanOrEqual(0);
});

test("generated cases ran, skipped ones did not, and test records are gone", () => {
  expect(steps).toEqual(["stepped"]);
  expect([...app.store.categories.values()].filter((c) => c.name.startsWith("sp-"))).toEqual([]);
});

test("the config's suites defaults reach every crudSuite", () => {
  expect(refused.length).toBeGreaterThanOrEqual(6);
});

afterAll(() => {
  expect(steps).not.toContain("skipped case ran");
});
