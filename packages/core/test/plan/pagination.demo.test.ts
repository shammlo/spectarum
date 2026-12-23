import { createApp } from "@spectarum-examples/demo-api";
import { DEMO_USERS } from "@spectarum-examples/demo-api/credentials";
import { describe, expect, it } from "vitest";
import {
  type CaseResult,
  createSession,
  defineResource,
  fetchTransport,
  resolveConfig,
  runPlan,
  type Transport,
} from "../../src/index.js";
import { createRunContext } from "../../src/internal.js";
import { Category, CategoryCreate, config } from "../resources/fixtures.js";
import { crudSuite } from "./named.js";

const categories = defineResource({
  platform: "admin",
  path: "/categories",
  retrieve: { response: Category },
  create: { body: CategoryCreate },
  delete: true,
  table: { pagination: true },
  sample: ({ unique }) => ({ name: unique("Category") }),
});

/**
 * The demo API, with another writer: the first `writes` times page 2 is asked for, a row is
 * added at the front of the table first (the table is ordered by id), as a test running in
 * parallel would, so every page shifts by one between the two requests.
 */
function setup(writes: number) {
  const app = createApp();
  const inner = fetchTransport({ fetch: (request) => Promise.resolve(app.fetch(request)) });
  let written = 0;
  const transport: Transport = {
    send(request) {
      if (request.method === "GET" && /[?&]page=2\b/.test(request.url) && written < writes) {
        written++;
        const now = new Date().toISOString();
        const id = -written;
        app.store.categories.set(id, {
          id,
          name: `parallel ${written}`,
          description: null,
          image_url: null,
          created_at: now,
          updated_at: now,
        });
      }
      return inner.send(request);
    },
  };
  const resolved = resolveConfig(config, {
    env: { ADMIN_EMAIL: DEMO_USERS.admin.email, ADMIN_PASSWORD: DEMO_USERS.admin.password },
  });
  const run = createRunContext({ runId: "pages1", workerIndex: 0 });
  return createSession(resolved, { categories }, { transport, run });
}

const failures = (results: readonly CaseResult[]) =>
  results
    .filter((result) => result.status === "failed")
    .map((result) => `${result.id}: ${(result.error as Error).message.split("\n")[0]}`);

describe("pages through results", () => {
  const plan = crudSuite(categories, { table: { checks: ["pagination"] } });

  it("reads the pages again when other tests add rows between them", async () => {
    expect(failures(await runPlan(plan, setup(2)))).toEqual([]);
  });

  it("passes on a table nobody else writes to", async () => {
    expect(failures(await runPlan(plan, setup(0)))).toEqual([]);
  });
});

describe("counts its rows in its total", () => {
  it("reads to the last page of an API that answers 404 after it", async () => {
    const counted = defineResource({
      ...categories,
      table: { search: ["name"], pagination: { total: "meta.total" } },
    } as never) as unknown as typeof categories;
    const plan = crudSuite(counted, { table: { checks: ["pagination-meta"] } });
    expect(failures(await runPlan(plan, setup(0)))).toEqual([]);
  });
});
