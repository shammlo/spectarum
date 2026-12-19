import { createApp } from "@spectarum-examples/demo-api";
import { DEMO_USERS } from "@spectarum-examples/demo-api/credentials";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  type CaseResult,
  createSession,
  defineResource,
  fetchTransport,
  resolveConfig,
  runPlan,
  type Transport,
  tooLong,
} from "../../src/index.js";
import { createRunContext } from "../../src/internal.js";
import { Category, CategoryCreate, config } from "../resources/fixtures.js";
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
  sample: ({ unique }) => ({ name: unique("Category") }),
});

/** The demo API, but storing names as slugs, like an API that normalizes a field. */
function setup() {
  const app = createApp();
  const inner = fetchTransport({ fetch: (request) => Promise.resolve(app.fetch(request)) });
  const transport: Transport = {
    async send(request) {
      const response = await inner.send(request);
      return {
        ...response,
        body: response.body.replace(
          /"name":"([^"]*)"/g,
          (_m, name: string) => `"name":"${slug(name)}"`,
        ),
      };
    },
  };
  const resolved = resolveConfig(config, {
    env: { ADMIN_EMAIL: DEMO_USERS.admin.email, ADMIN_PASSWORD: DEMO_USERS.admin.password },
  });
  const run = createRunContext({ runId: "checks1", workerIndex: 0 });
  return createSession(resolved, { categories }, { transport, run });
}

const slug = (name: string) => name.toLowerCase().replaceAll("-", "_");

function failures(results: readonly CaseResult[]): string[] {
  return results
    .filter((result) => result.status === "failed")
    .map((result) => `${result.id}: ${(result.error as Error).message.split("\n")[0]}`);
}

describe("crudSuite ignore and check", () => {
  it("compares every sent field by default, so a normalized one fails", async () => {
    const results = await runPlan(crudSuite(categories, { create: true, retrieve: true }), setup());
    expect(failures(results)).toHaveLength(1);
    expect(failures(results)[0]).toMatch(/^categories\/create\/creates-a-record: /);
  });

  it("skips ignored fields and runs your check on the stored record", async () => {
    const seen: { stored: unknown; sent: unknown }[] = [];
    const plan = crudSuite(categories, {
      create: {
        ignore: ["name"],
        check: ({ assert }, record, sent) => {
          seen.push({ stored: record.name, sent: sent.name });
          assert.equal(record.name, slug(String(sent.name)));
        },
      },
      update: {
        ignore: ["name"],
        check: ({ assert }, record) => assert.equal(record.name, slug(record.name)),
      },
      retrieve: true,
    });
    const results = await runPlan(plan, setup());
    expect(failures(results)).toEqual([]);
    expect(seen).toHaveLength(1);
    expect(seen[0]?.stored).toBe(slug(String(seen[0]?.sent)));
    expect(seen[0]?.stored).not.toBe(seen[0]?.sent);
  });

  it("fails the case when a check fails", async () => {
    const plan = crudSuite(categories, {
      create: {
        ignore: ["name"],
        check: ({ assert }) => assert.ok(false, "custom check failed"),
      },
    });
    const results = await runPlan(plan, setup());
    expect(failures(results)).toEqual([
      "categories/create/creates-a-record: categories › create › creates a record",
    ]);
    expect(String(results[0]?.error)).toContain("custom check failed");
  });

  it("reports an invalid request the API accepted with the request, response and curl", async () => {
    const plan = crudSuite(categories, {
      create: { valid: false, invalid: { only: [tooLong("name", 5)] } },
    });
    const [result] = await runPlan(plan, setup());
    const text = String(result?.error);
    expect(text).toContain('Expected 4xx with a "too_long" error on "name", got 201 Created.');
    expect(text).toContain("The API accepted an invalid payload.");
    expect(text).toMatch(/POST http:\/\/store\.test\/api\/v1\/categories {2}→ {2}201 Created/);
    expect(text).toContain("Reproduce:");
    expect(text).toContain("authorization: [redacted]");
    expect(result?.cleanup?.ok).toBe(true);
  });
});

describe("answers 404 for a missing record", () => {
  it("sends a UUID when the record's id is one, and a large integer otherwise", async () => {
    const app = createApp();
    const inner = fetchTransport({ fetch: (request) => Promise.resolve(app.fetch(request)) });
    const paths: string[] = [];
    const transport: Transport = {
      send(request) {
        paths.push(new URL(request.url).pathname);
        return inner.send(request);
      },
    };
    const resolved = resolveConfig(config, {
      env: { ADMIN_EMAIL: DEMO_USERS.admin.email, ADMIN_PASSWORD: DEMO_USERS.admin.password },
    });
    const byUuid = defineResource({
      platform: "admin",
      path: "/categories",
      retrieve: { response: z.object({ id: z.uuid(), name: z.string() }) },
    });
    const run = createRunContext({ runId: "notfound1", workerIndex: 0 });
    const session = createSession(resolved, { categories, byUuid }, { transport, run });
    const notFound = (result: CaseResult) => result.id.endsWith("answers-404-for-a-missing-record");

    const uuid = await runPlan(crudSuite(byUuid, { retrieve: true }), session);
    expect(uuid.filter(notFound).map((result) => result.status)).toEqual(["passed"]);
    expect(paths.at(-1)).toMatch(/\/categories\/00000000-0000-4000-8000-000000000000$/);

    const integer = await runPlan(crudSuite(categories, { retrieve: true }), session);
    expect(integer.filter(notFound).map((result) => result.status)).toEqual(["passed"]);
    expect(paths).toContainEqual(expect.stringMatching(/\/categories\/2147483647$/));
  });
});
