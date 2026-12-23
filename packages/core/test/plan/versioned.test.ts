import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  auth,
  createSession,
  crudSuite,
  defineAccess,
  defineResource,
  type Resource,
  resolveConfig,
  runPlan,
  type Transport,
} from "../../src/index.js";
import { createRunContext, planCases } from "../../src/internal.js";

const Page = z.object({ id: z.number(), title: z.string(), version: z.number().optional() });
const base = {
  platform: "admin",
  path: "/pages",
  retrieve: { response: Page },
  delete: true,
  sample: ({ unique }: { unique(label: string): string }) => ({ title: unique("page") }),
} as const;
const byHeader = defineResource({
  ...base,
  versioned: true,
  create: { body: z.object({ title: z.string().min(1) }) },
  update: true,
  patch: true,
});
const byField = defineResource({
  ...base,
  versioned: { field: "version" },
  create: { body: z.object({ title: z.string().min(1) }) },
  update: { body: z.object({ title: z.string().min(1), version: z.number().int() }) },
  patch: { body: z.object({ title: z.string().min(1).optional(), version: z.number().int() }) },
});

interface Options {
  /**
   * - `overwrites`: takes any version.
   * - `overwrites-anyway`: refuses an old one, after saving it.
   * - `frozen`: a change leaves the version as it was.
   * - `none`: sends no version.
   * - `refuses-all`: refuses the current one too.
   */
  readonly bug?: "overwrites" | "overwrites-anyway" | "frozen" | "none" | "refuses-all";
  readonly by: "header" | "field";
  readonly refusal?: number;
}

function pagesApi({ bug, by, refusal = by === "header" ? 412 : 409 }: Options) {
  const rows = new Map<number, { id: number; title: string; version: number }>();
  const sent: string[] = [];
  let next = 1;
  const transport: Transport = {
    async send(request) {
      const id = Number(new URL(request.url).pathname.split("/")[2]);
      const answer = (status: number, body?: { version?: number; [key: string]: unknown }) => ({
        status,
        headers: {
          "content-type": "application/json",
          ...(by === "header" &&
            bug !== "none" &&
            body?.version !== undefined && { etag: `"v${body.version}"` }),
        },
        body: body === undefined ? "" : JSON.stringify(body),
      });
      const row = rows.get(id);
      if (request.method === "POST") {
        const { title } = JSON.parse(String(request.body));
        if (title === undefined) return answer(422, { title: ["This field is required."] });
        if (title === "") return answer(422, { title: ["This field may not be blank."] });
        const made = { id: next++, title, version: 1 };
        rows.set(made.id, made);
        return answer(201, { ...made });
      }
      if (!row) return answer(404, { detail: "Not found." });
      if (request.method === "GET") {
        const { version, ...rest } = row;
        return answer(200, bug === "none" ? rest : { ...rest, version });
      }
      if (request.method === "DELETE") {
        rows.delete(id);
        return answer(204);
      }
      const { title, version } = JSON.parse(String(request.body));
      const required = [
        ...(request.method === "PUT" && title === undefined ? ["title"] : []),
        ...(by === "field" && version === undefined ? ["version"] : []),
      ];
      if (required.length > 0) {
        const message = ["This field is required."];
        return answer(422, Object.fromEntries(required.map((field) => [field, message])));
      }
      sent.push(`${request.method} ${request.headers["if-match"] ?? version}`);
      const current =
        by === "header"
          ? [undefined, `"v${row.version}"`].includes(request.headers["if-match"])
          : version === row.version;
      const refused = bug === "refuses-all" || (!current && bug !== "overwrites");
      if (refused && bug !== "overwrites-anyway") return answer(refusal, { detail: "Changed." });
      if (title === "") return answer(422, { title: ["This field may not be blank."] });
      if (title !== undefined) row.title = title;
      if (bug !== "frozen") row.version++;
      return refused ? answer(refusal, { detail: "Changed." }) : answer(200, { ...row });
    },
  };
  return { transport, rows, sent };
}

const personas = { ada: auth.bearer("ada"), ben: auth.bearer("ben") };
const config = resolveConfig({
  platforms: { admin: { baseUrl: "http://api.test", auth: personas.ada } },
  access: defineAccess({ platform: "admin", personas }),
});

async function run(options: Options, grep?: RegExp, suiteOptions: object = {}) {
  const api = pagesApi(options);
  const pages = (options.by === "header" ? byHeader : byField) as Resource;
  const session = createSession(
    config,
    { pages },
    { transport: api.transport, run: createRunContext({ runId: "vers1", workerIndex: 0 }) },
  );
  const results = await runPlan(crudSuite(pages, suiteOptions), session, { ...(grep && { grep }) });
  await session.close();
  expect(api.rows.size).toBe(0);
  return {
    sent: api.sent,
    failed: results
      .filter(({ status }) => status === "failed")
      .map(({ id, error }) => [id.replace("pages/", ""), String((error as Error).message)]),
  };
}
const OLD = /old version/;

describe("a versioned resource", () => {
  it("gets one case on update and on patch, and none without them or without `versioned`", () => {
    const ids = (resource: Resource, options = {}) =>
      planCases(crudSuite(resource, options))
        .map(({ id }) => id)
        .filter((id) => id.includes("old-version"));
    expect(ids(byHeader as Resource)).toEqual([
      "pages/update/refuses-a-change-to-an-old-version",
      "pages/patch/refuses-a-change-to-an-old-version",
    ]);
    expect(ids(byHeader as Resource, { patch: false, update: { valid: false } })).toEqual([]);
    const { versioned: _, ...plain } = byHeader;
    expect(ids(defineResource(plain as never))).toEqual([]);
  });

  it.each(["header", "field"] as const)(
    "passes an API that keeps versions by %s, every other case too",
    async (by) => {
      const { failed, sent } = await run({ by });
      expect(failed).toEqual([]);
      expect(sent).toContain(by === "header" ? 'PUT "v1"' : "PUT 1");
    },
  );

  it.each(["header", "field"] as const)("catches lost changes, by %s", async (by) => {
    const cases = [
      ["overwrites", /accepted a change to an old version of pages \d+, so the one saved in/],
      ["overwrites-anyway", /answered 4\d\d, but changed pages \d+ anyway/],
      ["frozen", /is still .*1.* after a change/],
      ["none", /answered without/],
    ] as const;
    for (const [bug, message] of cases) {
      const { failed } = await run({ by, bug }, OLD);
      expect(failed).toEqual([
        ["update/refuses-a-change-to-an-old-version", expect.stringMatching(message)],
        ["patch/refuses-a-change-to-an-old-version", expect.stringMatching(message)],
      ]);
    }
  });

  it("does not pass because the API refuses the current version too", async () => {
    const { failed } = await run({ by: "header", bug: "refuses-all" }, OLD);
    expect(failed).toHaveLength(2);
    expect(failed[0]?.[1]).toMatch(/412 \(expected 200 or 202\)/);
  });

  it("holds the API to the status, which can be given", async () => {
    const wrong = await run({ by: "header", refusal: 409 }, OLD);
    expect(wrong.failed[0]?.[1]).toMatch(/answered 409, not 412/);
    const other = defineResource({ ...byHeader, versioned: { refused: [409, 428] } });
    const api = pagesApi({ by: "header", refusal: 409 });
    const session = createSession(config, { other }, { transport: api.transport });
    const results = await runPlan(crudSuite(other), session, { grep: OLD });
    expect(results.map(({ status }) => status)).toEqual(["passed", "passed"]);
  });

  it("sends the current version in other people's requests too, so it is not why they fail", async () => {
    const { sent } = await run({ by: "field" }, /personas|protected/, {
      personas: { ben: { update: 200, patch: 200 } },
      protectedFields: true,
    });
    expect(sent.length).toBeGreaterThan(2);
    expect(new Set(sent)).toEqual(new Set(["PUT 1", "PATCH 1"]));
  });

  it("says what is wrong when the resource is defined", () => {
    const define =
      (versioned: unknown, more: object = {}) =>
      () =>
        defineResource({ ...base, update: true, ...more, versioned } as never);
    expect(define({ feild: "v" })).toThrow(/versioned\.feild: unknown option/);
    expect(define({ field: "" })).toThrow(/must name a field/);
    expect(define({ refused: "412" })).toThrow(/must be a status/);
    expect(define("etag")).toThrow(/must be true or/);
    expect(define(true, { retrieve: false })).toThrow(/needs `retrieve`/);
    expect(define(true, { update: false })).toThrow(/has neither/);
    expect(define(false, { retrieve: false })).not.toThrow();
  });
});
