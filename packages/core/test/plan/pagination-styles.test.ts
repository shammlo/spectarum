import { describe, expect, it } from "vitest";
import {
  type CaseResult,
  createSession,
  defineResource,
  type Pagination,
  resolveConfig,
  runPlan,
  sweep,
  type Transport,
} from "../../src/index.js";
import { createRunContext, linkQuery, pagingOf } from "../../src/internal.js";
import { crudSuite } from "./named.js";

interface Bugs {
  /** The total counts one row too many. */
  readonly total?: boolean;
  /** The last page still links to a next one. */
  readonly endlessNext?: boolean;
}

/**
 * An API with every way of paging at once: `?page&page_size`, `?offset&limit` and
 * `?cursor&limit`, answering `{ results, total, next_cursor, links: { next, prev } }`.
 */
function fakeApi(bugs: Bugs = {}) {
  const rows = new Map<number, { id: number; name: string }>();
  for (let id = 1; id <= 5; id++) rows.set(id, { id, name: `seeded ${id}` });
  let nextId = 100;
  const json = (status: number, body: unknown) => ({
    status,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const transport: Transport = {
    async send(request) {
      const url = new URL(request.url);
      const id = Number(url.pathname.split("/")[2]);
      if (request.method === "POST") {
        const row = { id: nextId++, ...(JSON.parse(String(request.body)) as { name: string }) };
        rows.set(row.id, row);
        return json(201, row);
      }
      if (request.method === "DELETE") return json(rows.delete(id) ? 204 : 404, null);
      if (id) return rows.has(id) ? json(200, rows.get(id)) : json(404, {});
      const q = url.searchParams;
      const search = q.get("search");
      const all = [...rows.values()].filter((row) => !search || row.name.includes(search));
      const size = Number(q.get("limit") ?? q.get("page_size") ?? 10);
      const start = q.has("cursor")
        ? Number(atob(q.get("cursor") as string))
        : q.has("offset")
          ? Number(q.get("offset"))
          : (Number(q.get("page") ?? 1) - 1) * size;
      const page = all.slice(start, start + size);
      const more = start + size < all.length || bugs.endlessNext === true;
      const link = (at: number) => `/products?cursor=${btoa(String(at))}&limit=${size}`;
      return json(200, {
        results: page,
        total: all.length + (bugs.total ? 1 : 0),
        next_cursor: more ? btoa(String(start + size)) : null,
        links: { next: more ? link(start + size) : null, prev: start > 0 ? link(0) : null },
      });
    },
  };
  return { rows, transport };
}

const config = resolveConfig({ platforms: { admin: { baseUrl: "http://api.test" } } });

const productsWith = (pagination: Pagination) =>
  defineResource({
    platform: "admin",
    path: "/products",
    create: true,
    delete: true,
    table: { items: "results", search: ["name"], pagination },
    sample: ({ unique }) => ({ name: unique("lamp") }),
  });

const failures = (results: readonly CaseResult[]) =>
  results
    .filter((result) => result.status === "failed")
    .map(
      (result) =>
        `${result.titlePath.at(-1)}: ${(result.error as Error).message.replace(/\s+/g, " ")}`,
    );

async function run(pagination: Pagination, bugs: Bugs = {}) {
  const products = productsWith(pagination);
  const api = fakeApi(bugs);
  const session = createSession(
    config,
    { products },
    { transport: api.transport, run: createRunContext({ runId: "pages2", workerIndex: 0 }) },
  );
  const plan = crudSuite(products, {
    create: false,
    delete: false,
    table: {
      checks: [
        "pagination",
        ...(typeof pagination === "object" && pagination.total
          ? (["pagination-meta"] as const)
          : []),
      ],
    },
  });
  const results = await runPlan(plan, session);
  await session.close();
  return { results, titles: results.map((result) => result.titlePath.at(-1)) };
}

describe("pagination styles in list checks", () => {
  it("pages by offset", async () => {
    const { results } = await run("offset");
    expect(failures(results)).toEqual([]);
  });

  it("pages by cursor, finding the next cursor on its own", async () => {
    const { results } = await run("cursor");
    expect(failures(results)).toEqual([]);
  });

  it("follows next links, and checks next, prev and the total", async () => {
    const { results, titles } = await run({
      style: "cursor",
      next: "links.next",
      prev: "links.prev",
      total: "total",
    });
    expect(titles).toEqual(["pages through results", "counts its rows in its total"]);
    expect(failures(results)).toEqual([]);
  });

  it("fails a total that does not count the rows", async () => {
    const { results } = await run({ style: "page", total: "total" }, { total: true });
    expect(failures(results)).toEqual([
      expect.stringMatching(
        /counts its rows in its total: .*total of products .* is 2, but its pages hold 1 row/,
      ),
    ]);
  });

  it("fails a last page that still has a next one", async () => {
    const { results } = await run(
      { style: "cursor", next: "next_cursor", total: "total" },
      { endlessNext: true },
    );
    expect(failures(results)).toEqual([
      expect.stringMatching(
        /counts its rows in its total: .*last page of products .* still has a next page/,
      ),
    ]);
  });

  it("checks what pagination states when the resource is defined", () => {
    expect(() => productsWith("pages" as never)).toThrow(
      /table on \/products: pagination must be true, "page", "offset", "cursor"/,
    );
    expect(() => productsWith({ style: "cursor", nxt: "x" } as never)).toThrow(
      /pagination\.nxt: unknown option/,
    );
  });
});

describe("pagingOf", () => {
  it("asks for the first page and the next in each style", () => {
    const page = pagingOf(true);
    expect(page?.first(20)).toEqual({ page: 1, page_size: 20 });
    expect(page?.after({ page: 1, page_size: 20, q: "x" }, {})).toEqual({
      page: 2,
      page_size: 20,
      q: "x",
    });
    const offset = pagingOf("offset", { limit: "take", offset: "skip" });
    expect(offset?.first(10)).toEqual({ skip: 0, take: 10 });
    expect(offset?.after({ skip: 10, take: 10 }, {})).toEqual({ skip: 20, take: 10 });
    const cursor = pagingOf("cursor");
    expect(cursor?.first(5)).toEqual({ limit: 5 });
    expect(cursor?.after({ limit: 5 }, { meta: { next_cursor: "c2" } })).toEqual({
      limit: 5,
      cursor: "c2",
    });
    expect(cursor?.after({ limit: 5 }, { next_cursor: null })).toBeUndefined();
    expect(pagingOf(false)).toBeUndefined();
  });

  it("reads a next link's query", () => {
    expect(linkQuery("https://api.test/x?cursor=b&limit=2")).toEqual({ cursor: "b", limit: "2" });
    expect(linkQuery("?page=3")).toEqual({ page: "3" });
    expect(linkQuery("c2")).toBeUndefined();
    const linked = pagingOf({ next: "links.next" });
    expect(
      linked?.after({ page: 1, page_size: 2, q: "a" }, { links: { next: "/x?page=2" } }),
    ).toEqual({ page_size: 2, q: "a", page: "2" });
  });
});

describe("sweep through cursor pages", () => {
  it("reads every page by its cursor and stops at the last", async () => {
    const products = productsWith("cursor");
    const api = fakeApi();
    const marked = createRunContext({ runId: "sweep2", workerIndex: 0 });
    for (let n = 0; n < 150; n++) {
      api.rows.set(1000 + n, { id: 1000 + n, name: marked.unique("left") });
    }
    const report = await sweep(config, { products }, { transport: api.transport, dryRun: true });
    expect(report.found).toHaveLength(150);
    expect(report.unread).toEqual([]);
  });
});
