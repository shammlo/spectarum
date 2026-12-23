import { createApp } from "@spectarum-examples/demo-api";
import { DEMO_USERS } from "@spectarum-examples/demo-api/credentials";
import { describe, expect, it } from "vitest";
import {
  createSession,
  defineResource,
  fetchTransport,
  type PaginationOptions,
  resolveConfig,
  runPlan,
} from "../../src/index.js";
import { createRunContext, planCases } from "../../src/internal.js";
import { Category, CategoryCreate, config } from "../resources/fixtures.js";
import { crudSuite } from "./named.js";

/** The demo API holds a page to 100 rows, whatever is asked, and says the size it used. */
async function check(
  pagination: PaginationOptions,
  answer?: (size: number) => Response | undefined,
) {
  const categories = defineResource({
    platform: "admin",
    path: "/categories",
    retrieve: { response: Category },
    create: { body: CategoryCreate },
    delete: true,
    table: { pagination },
    sample: ({ unique }) => ({ name: unique("Category") }),
  });
  const app = createApp();
  const sizes: number[] = [];
  const session = createSession(
    resolveConfig(config, {
      env: { ADMIN_EMAIL: DEMO_USERS.admin.email, ADMIN_PASSWORD: DEMO_USERS.admin.password },
    }),
    { categories },
    {
      transport: fetchTransport({
        fetch: async (request) => {
          const size = new URL(request.url).searchParams.get("page_size");
          if (size === null) return app.fetch(request);
          sizes.push(Number(size));
          return answer?.(Number(size)) ?? app.fetch(request);
        },
      }),
      run: createRunContext({ runId: "size1", workerIndex: 0 }),
    },
  );
  const plan = crudSuite(categories, { table: { checks: ["page-size"] } });
  const [result] = await runPlan(plan, session);
  return {
    title: planCases(plan)[0]?.titlePath.at(-1),
    sizes,
    error: (result?.error as Error | undefined)?.message ?? "",
  };
}

const at = "2026-01-01T00:00:00.000Z";
const ROW = { name: "x", description: null, image_url: null, created_at: at, updated_at: at };
const page = (rows: number, meta: object = {}) =>
  new Response(
    JSON.stringify({ data: Array.from({ length: rows }, (_, id) => ({ ...ROW, id })), meta }),
    { headers: { "content-type": "application/json" } },
  );

describe("the page-size check", () => {
  it("asks for the most rows, then for one more", async () => {
    const { title, sizes, error } = await check({ maxSize: 100, size: "meta.page_size" });
    expect(error).toBe("");
    expect(title).toBe("holds a page to 100 rows");
    expect(sizes).toEqual([100, 101]);
  });

  it("fails on an API that gives what is asked", async () => {
    const reported = await check({ maxSize: 50, size: "meta.page_size" });
    expect(reported.error).toContain("says its page is of 51; its stated `maxSize` is 50");
    const rows = await check({ maxSize: 2 }, (size) => page(size));
    expect(rows.error).toContain("Asked for 3 rows, the table of categories answered 3");
  });

  it("takes a refusal, not an error", async () => {
    const answering = (status: number) => (size: number) =>
      size > 100 ? new Response("{}", { status }) : undefined;
    expect((await check({ maxSize: 100 }, answering(422))).error).toBe("");
    expect((await check({ maxSize: 100 }, answering(500))).error).toContain("answered 500");
  });

  it("says so when a short table shows nothing", async () => {
    const short = await check({ maxSize: 100 });
    expect(short.error).toContain("it does not say which");
    expect(short.error).toContain('size: "meta.page_size"');
    const cut = await check({ maxSize: 2, total: "meta.total" }, () => page(2, { total: 9 }));
    expect(cut.error).toBe("");
    const wrong = await check({ maxSize: 100, size: "meta.nowhere" });
    expect(wrong.error).toContain("has no page size where `pagination.size` says");
  });

  it("needs a stated size, a whole number above 0", async () => {
    await expect(check({ total: "meta.total" })).rejects.toThrow(/needs a `pagination.maxSize`/);
    await expect(check({ maxSize: 0 })).rejects.toThrow(/maxSize must be a whole number above 0/);
  });
});
