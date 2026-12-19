import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  type CaseResult,
  createClient,
  createSession,
  crudSuite,
  defineResource,
  ResponseHeaderError,
  resolveConfig,
  runPlan,
  SchemaValidationError,
  type Transport,
} from "../../src/index.js";
import { createRunContext, extraFields, headerProblems, jsonSchemaOf } from "../../src/internal.js";

interface Behaviour {
  /** Answers with a field the schema does not describe. */
  readonly leaks?: boolean;
  /** Creates a new record on every replay, ignoring the key. */
  readonly ignoresKey?: boolean;
  /** Keeps a deleted record in the list. */
  readonly listsDeleted?: boolean;
  /** Allows any origin in a preflight. */
  readonly anyOrigin?: boolean;
  readonly noLocation?: boolean;
}

/**
 * A small products API: idempotency keys, soft deletes (`?include_deleted=true`), CORS for
 * https://app.test, and a `Location` on creates.
 */
function fakeApi(behaviour: Behaviour = {}) {
  type Row = { id: number; name: string; deleted: boolean; secret?: string };
  const rows = new Map<number, Row>();
  const keys = new Map<string, Row>();
  let nextId = 1;
  const json = (status: number, body: unknown, headers: Record<string, string> = {}) => ({
    status,
    headers: { "content-type": "application/json", ...headers },
    body: body === null ? "" : JSON.stringify(body),
  });
  const shown = ({ deleted: _deleted, ...row }: Row) =>
    behaviour.leaks ? { ...row, passwordHash: "x" } : row;
  const transport: Transport = {
    async send(request) {
      const url = new URL(request.url);
      const id = Number(url.pathname.split("/")[2]);
      if (request.method === "OPTIONS") {
        const origin = request.headers.origin ?? "";
        const allowed = behaviour.anyOrigin || origin === "https://app.test";
        return {
          status: 204,
          headers: allowed
            ? {
                "access-control-allow-origin": behaviour.anyOrigin ? "*" : origin,
                "access-control-allow-methods": "GET, POST, PUT, DELETE",
                "access-control-allow-headers": "Authorization, Content-Type",
                "access-control-allow-credentials": "true",
              }
            : {},
          body: "",
        };
      }
      if (request.method === "POST") {
        const key = request.headers["idempotency-key"];
        const body = JSON.parse(String(request.body)) as { name: string };
        const known = key && !behaviour.ignoresKey ? keys.get(key) : undefined;
        if (known && known.name !== body.name) return json(422, { detail: "key reused" });
        const row = known ?? { id: nextId++, name: body.name, deleted: false };
        rows.set(row.id, row);
        if (key) keys.set(key, row);
        return json(
          201,
          shown(row),
          behaviour.noLocation ? {} : { location: `/products/${row.id}` },
        );
      }
      const row = rows.get(id);
      if (request.method === "DELETE") {
        if (!row || row.deleted) return json(404, {});
        row.deleted = true;
        return json(204, null);
      }
      if (id) return row && !row.deleted ? json(200, shown(row)) : json(404, {});
      const search = url.searchParams.get("search") ?? "";
      const withDeleted = url.searchParams.get("include_deleted") === "true";
      return json(
        200,
        [...rows.values()]
          .filter((r) => r.name.includes(search))
          .filter((r) => withDeleted || !r.deleted || behaviour.listsDeleted)
          .map(shown),
      );
    },
  };
  return transport;
}

const Product = z.object({ id: z.number(), name: z.string() });
const config = resolveConfig({ platforms: { admin: { baseUrl: "http://api.test" } } });

const products = defineResource({
  platform: "admin",
  path: "/products",
  strict: true,
  retrieve: { response: Product },
  create: {
    body: z.object({ name: z.string() }),
    idempotency: { conflict: 422 },
    responseHeaders: { location: /^\/products\/\d+$/ },
  },
  table: { search: ["name"] },
  delete: { soft: { includeDeleted: { include_deleted: true } } },
  sample: ({ unique }) => ({ name: unique("lamp") }),
});

const failures = (results: readonly CaseResult[]) =>
  results
    .filter((result) => result.status === "failed")
    .map(
      (result) =>
        `${result.titlePath.slice(1).join(" › ")}: ${(result.error as Error).message.replace(/\s+/g, " ")}`,
    );

async function run(behaviour: Behaviour = {}) {
  const session = createSession(
    config,
    { products },
    {
      transport: fakeApi(behaviour),
      run: createRunContext({ runId: "checks1", workerIndex: 0 }),
    },
  );
  const plan = crudSuite(products, {
    create: { invalid: false },
    table: { checks: ["includes"] },
    cors: { origin: "https://app.test", credentials: true, refuses: "https://evil.test" },
  });
  const results = await runPlan(plan, session);
  await session.close();
  return results;
}

describe("generated checks", () => {
  it("pass against an API that behaves", async () => {
    const results = await run();
    expect(failures(results)).toEqual([]);
    expect(results.map((result) => result.titlePath.slice(1).join(" › "))).toEqual(
      expect.arrayContaining([
        "create › replays a create with the same Idempotency-Key",
        "delete › removes the record",
        "cors › allows create from https://app.test",
        "cors › allows delete from https://app.test",
        "cors › refuses https://evil.test",
      ]),
    );
  });

  it("fail a response with a field the strict schema does not describe", async () => {
    expect(failures(await run({ leaks: true }))).toContainEqual(
      expect.stringMatching(
        /create › creates a record: .*passwordHash: is not in the schema \(strict\)/,
      ),
    );
  });

  it("fail a replay that makes a second record", async () => {
    expect(failures(await run({ ignoresKey: true }))).toEqual([
      expect.stringMatching(
        /replays a create with the same Idempotency-Key: .*made products \d+ instead of answering with products \d+/,
      ),
    ]);
  });

  it("fail a soft delete that leaves the record in the table", async () => {
    expect(failures(await run({ listsDeleted: true }))).toEqual([
      expect.stringMatching(
        /delete › removes the record: .*is still in the table after it was deleted/,
      ),
    ]);
  });

  it("fail a preflight that allows any origin with credentials", async () => {
    const found = failures(await run({ anyOrigin: true }));
    expect(found).toContainEqual(
      expect.stringMatching(
        /allows create from https:\/\/app.test: .*allows origin "\*".*with credentials/,
      ),
    );
    expect(found).toContainEqual(
      expect.stringMatching(/refuses https:\/\/evil.test: .*is allowed/),
    );
  });

  it("fail a create without the headers it must have", async () => {
    expect(failures(await run({ noLocation: true }))).toContainEqual(
      expect.stringMatching(/create › creates a record: .*location is missing/),
    );
  });
});

describe("strict schemas and response headers on every call", () => {
  it("throws for a leaked field, and lets it through without strict", async () => {
    const strictApi = createClient(config, { products }, { transport: fakeApi({ leaks: true }) });
    const error = await strictApi.products.create({ name: "a" }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(SchemaValidationError);
    const loose = defineResource({ ...products, strict: false });
    const looseApi = createClient(config, { loose }, { transport: fakeApi({ leaks: true }) });
    await looseApi.loose.create({ name: "a" });
    expect((await looseApi.loose.retrieve(1)).status).toBe(200);
  });

  it("checks values, patterns, presence and absence", () => {
    expect(
      headerProblems(
        { "cache-control": "public", server: "nginx/1.2", location: "/x/1" },
        {
          "Cache-Control": /no-store/,
          server: false,
          location: true,
          "x-content-type-options": "nosniff",
          "x-request-id": (value) => value.length > 0,
        },
      ),
    ).toEqual([
      'cache-control is "public", expected /no-store/',
      'server must be absent, got "nginx/1.2"',
      "x-content-type-options is missing",
      "x-request-id is missing",
    ]);
    expect(new ResponseHeaderError("GET /x", ["a"]).message).toContain("GET /x answered without");
  });

  it("checks the new options when the resource is defined", () => {
    expect(() =>
      defineResource({ ...products, create: { idempotency: { header: "bad header" } } }),
    ).toThrow(/create on \/products: idempotency.header must be a header name/);
    expect(() =>
      defineResource({ ...products, delete: { soft: { includeDeleted: "yes" } as never } }),
    ).toThrow(/soft.includeDeleted must be the query/);
    expect(() =>
      defineResource({ ...products, responseHeaders: { location: 3 } as never }),
    ).toThrow(/responseHeaders.location must be a value/);
    expect(() => crudSuite(products, { cors: { origin: "app.test" } })).toThrow(
      /cors.origin: give the web app's origin/,
    );
  });
});

describe("extraFields", () => {
  it("finds undescribed fields at any depth, and allows what the schema allows", () => {
    const Order = z.object({
      id: z.number(),
      items: z.array(z.object({ sku: z.string() })),
      meta: z.looseObject({ source: z.string() }),
      payment: z.union([z.object({ card: z.string() }), z.object({ iban: z.string() })]),
    });
    expect(
      extraFields(
        {
          id: 1,
          items: [{ sku: "a" }, { sku: "b", cost: 3 }],
          meta: { source: "web", anything: true },
          payment: { iban: "x" },
          internal: 1,
        },
        jsonSchemaOf(Order),
      ),
    ).toEqual([["items", 1, "cost"], ["internal"]]);
  });
});
