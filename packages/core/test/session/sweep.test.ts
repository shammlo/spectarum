import { describe, expect, it } from "vitest";
import { z } from "zod";
import { defineResource, resolveConfig, sweep, type Transport } from "../../src/index.js";
import { createRunContext, generateRunId } from "../../src/internal.js";

const config = resolveConfig({ platforms: { admin: { baseUrl: "http://api.test" } } });
const Row = z.object({ id: z.number(), name: z.string(), status: z.string() });

const items = defineResource({
  platform: "admin",
  path: "/items",
  table: { response: Row, pagination: true, params: { page: "page", pageSize: "limit" } },
  delete: true,
});
// No delete: an earlier run's records are deactivated instead.
const users = defineResource({
  platform: "admin",
  path: "/users",
  list: { response: Row },
  cleanup: ({ id, http }) => http.patch(`/users/${id}`, { status: "inactive" }),
});
const notes = defineResource({ platform: "admin", path: "/notes", list: { response: Row } });

/** An API with 150 items over two pages and 3 users; it records what it was asked. */
function api(
  paging: { cap?: number; ignorePage?: boolean; failPage?: number; pastEnd?: 404 } = {},
) {
  const earlier = createRunContext({ runId: "earlier", workerIndex: 0 });
  const other = createRunContext({ runId: "other", workerIndex: 1 });
  const items = Array.from({ length: 150 }, (_, i) => ({
    id: i + 1,
    // One test record per page, the rest the app's own.
    name: i === 3 || i === 120 ? earlier.unique("item") : `Item ${i + 1}`,
    status: "active",
  }));
  const users = [
    { id: 1, name: "Ada", status: "active" },
    { id: 2, name: other.unique("user"), status: "active" },
    { id: 3, name: other.unique("user"), status: "inactive" },
  ];
  const calls: string[] = [];
  const transport: Transport = {
    async send(request) {
      const url = new URL(request.url);
      calls.push(`${request.method} ${url.pathname}${url.search}`);
      const json = (body: unknown) => ({ status: 200, headers: {}, body: JSON.stringify(body) });
      if (request.method === "GET" && url.pathname === "/items") {
        const page = paging.ignorePage ? 1 : Number(url.searchParams.get("page"));
        const limit = Math.min(Number(url.searchParams.get("limit")), paging.cap ?? Infinity);
        if (page === paging.failPage) return { status: 500, headers: {}, body: "{}" };
        const rows = items.slice((page - 1) * limit, page * limit);
        if (rows.length === 0 && paging.pastEnd) {
          return { status: paging.pastEnd, headers: {}, body: '{"detail":"Invalid page."}' };
        }
        return json(rows);
      }
      if (request.method === "GET" && url.pathname === "/users/list") return json(users);
      if (request.method === "GET" && url.pathname === "/notes/list") return json([]);
      return { status: 204, headers: {}, body: "" };
    },
  };
  return { transport, calls, run: { earlier, other } };
}

describe("sweep", () => {
  it("finds every page's test records and removes each the way its resource does", async () => {
    const { transport, calls } = api();
    const report = await sweep(config, { items, users, notes }, { transport });
    expect(report.found.map(({ resource, id }) => `${resource} ${id}`)).toEqual([
      "items 4",
      "items 121",
      "users 2",
      "users 3",
    ]);
    expect(calls).toEqual(
      expect.arrayContaining([
        "GET /items?page=1&limit=100",
        "GET /items?page=2&limit=100",
        "DELETE /items/4",
        "DELETE /items/121",
        "PATCH /users/2",
      ]),
    );
    expect(report.ok).toBe(true);
    expect(report.skipped).toEqual([{ resource: "notes", reason: "no delete and no cleanup" }]);
  });

  it("removes nothing on a dry run, and keeps to one run, and skips what it is told", async () => {
    const { transport, calls } = api();
    const dry = await sweep(config, { items, users }, { transport, dryRun: true });
    expect(dry.found).toHaveLength(4);
    expect(dry.results).toEqual([]);
    expect(calls.every((call) => call.startsWith("GET"))).toBe(true);

    const one = await sweep(
      config,
      { items, users },
      {
        transport,
        dryRun: true,
        runId: "other",
        skip: (_, row) => row.status === "inactive",
      },
    );
    expect(one.found.map(({ resource, id }) => `${resource} ${id}`)).toEqual(["users 2"]);
  });

  it("reads on past a page the API capped below the size asked", async () => {
    const { transport, calls } = api({ cap: 20 });
    const report = await sweep(config, { items }, { transport, dryRun: true });
    expect(report.found.map(({ id }) => id)).toEqual([4, 121]);
    expect(calls.filter((call) => call.startsWith("GET"))).toHaveLength(9); // 8 pages, then empty
    expect(report.ok).toBe(true);
  });

  it("takes a 404 past the last page as the end, and one for the first as a failure", async () => {
    const { transport } = api({ pastEnd: 404 });
    const report = await sweep(config, { items }, { transport, dryRun: true });
    expect(report.found.map(({ id }) => id)).toEqual([4, 121]);
    expect(report.unread).toEqual([]);
    expect(report.ok).toBe(true);

    const missing: Transport = { send: async () => ({ status: 404, headers: {}, body: "{}" }) };
    const wrong = await sweep(config, { items }, { transport: missing, dryRun: true });
    expect(wrong.unread).toEqual([
      { resource: "items", reason: "page 1 of its table answered 404" },
    ]);
    expect(wrong.ok).toBe(false);
  });

  it("stops when the API ignores the page, without counting a record twice", async () => {
    const { transport, calls } = api({ ignorePage: true });
    const report = await sweep(config, { items }, { transport, dryRun: true });
    expect(report.found.map(({ id }) => id)).toEqual([4]);
    expect(calls).toEqual(["GET /items?page=1&limit=100", "GET /items?page=2&limit=100"]);
  });

  it("reports a page that failed, or maxPages reached, and is then not ok", async () => {
    const failed = await sweep(config, { items }, { transport: api({ failPage: 2 }).transport });
    expect(failed.unread).toEqual([
      { resource: "items", reason: "page 2 of its table answered 500" },
    ]);
    expect(failed.ok).toBe(false);
    const short = await sweep(
      config,
      { items },
      { transport: api().transport, dryRun: true, maxPages: 1 },
    );
    expect(short.unread[0]?.reason).toMatch(/maxPages \(1\)/);
    expect(short.ok).toBe(false);
  });
});

describe("sweep olderThan", () => {
  it("removes only records from runs that started long enough ago", async () => {
    const hourAgo = createRunContext({
      runId: generateRunId(Date.now() - 2 * 3_600_000),
      workerIndex: 0,
    });
    const now = createRunContext({ runId: generateRunId(), workerIndex: 0 });
    const byHand = createRunContext({ runId: "ci-shard-1", workerIndex: 0 });
    const rows = [
      { id: 1, name: hourAgo.unique("old"), status: "active" },
      { id: 2, name: now.unique("new"), status: "active" },
      { id: 3, name: byHand.unique("hand"), status: "active" },
    ];
    const transport: Transport = {
      async send() {
        return { status: 200, headers: {}, body: JSON.stringify(rows) };
      },
    };
    const report = await sweep(
      config,
      { users },
      { transport, dryRun: true, olderThan: 3_600_000 },
    );
    expect(report.found.map(({ id }) => id)).toEqual([1]);
  });
});
