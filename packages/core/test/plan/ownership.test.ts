import { createApp } from "@spectarum-examples/demo-api";
import { DEMO_USERS } from "@spectarum-examples/demo-api/credentials";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  auth,
  type CrudSuiteOptions,
  createSession,
  crudSuite,
  defineAccess,
  defineAction,
  defineConfig,
  defineResource,
  fetchTransport,
  type Resource,
  resolveConfig,
  runPlan,
  type Transport,
} from "../../src/index.js";
import { createRunContext, planCases } from "../../src/internal.js";
import { access, roles, stats, users } from "../access/fixtures.js";
import { config as baseConfig } from "../resources/fixtures.js";

const Note = z.object({ id: z.number(), text: z.string(), pinned: z.boolean() });
const notes = defineResource({
  platform: "admin",
  path: "/notes",
  table: { response: Note, pagination: true },
  retrieve: { response: Note },
  create: { body: z.object({ text: z.string() }) },
  update: true,
  patch: true,
  delete: true,
  sample: ({ unique }) => ({ text: unique("note") }),
});
const pin = defineAction(notes, "pin", { endpoint: "POST /:id/pin", response: Note });

type NotesDefinition = typeof notes extends Resource<infer TDef> ? TDef : never;

type Bug =
  | "retrieve"
  | "update"
  | "patch"
  | "delete"
  | "pin"
  | "table"
  /** Answers 404 to the update of someone else's note, after saving it. */
  | "update-anyway"
  /** Answers 404 to the delete of someone else's note, after deleting it. */
  | "delete-anyway"
  /** Refuses everyone, the owner too. */
  | "nobody-reads"
  /** The table is empty for everyone. */
  | "empty-table";

interface Row {
  id: number;
  owner: string;
  text: string;
  pinned: boolean;
}

/** Notes private to the user whose token made them, with one hole in it. */
function notesApi(bug?: Bug, { status = 404, pageSize = 2 } = {}) {
  const rows = new Map<number, Row>();
  const calls: string[] = [];
  let next = 1;
  // More than a page of everyone's, so a record is not on the first page by chance.
  for (const owner of ["ada", "ada", "ada", "ben", "ben", "ben"]) {
    rows.set(next, { id: next++, owner, text: `old ${next}`, pinned: false });
  }
  const transport: Transport = {
    async send(request) {
      const url = new URL(request.url);
      const user = (request.headers.authorization ?? "").replace("Bearer ", "");
      calls.push(`${user} ${request.method} ${url.pathname}`);
      const answer = (code: number, body?: unknown) => ({
        status: code,
        headers: { "content-type": "application/json" },
        body: body === undefined ? "" : JSON.stringify(body),
      });
      const refuse = () => answer(status, { detail: "No." });
      const show = ({ owner: _, ...row }: Row) => row;
      const [, , id, action] = url.pathname.split("/");
      const input = request.body ? JSON.parse(String(request.body)) : {};
      if (id === undefined) {
        if (request.method === "POST") {
          const row = { id: next++, owner: user, text: input.text, pinned: false };
          rows.set(row.id, row);
          return answer(201, show(row));
        }
        if (bug === "empty-table") return answer(200, []);
        const all = [...rows.values()].filter((row) => bug === "table" || row.owner === user);
        const from = (Number(url.searchParams.get("page")) - 1) * pageSize;
        const page = all.slice(from, from + pageSize);
        // Past the end, as Django REST Framework answers it.
        return from > 0 && page.length === 0
          ? answer(404, { detail: "Invalid page." })
          : answer(200, page.map(show));
      }
      const row = rows.get(Number(id));
      if (!row) return answer(404, { detail: "Not found." });
      const operation =
        action ??
        { GET: "retrieve", PUT: "update", PATCH: "patch", DELETE: "delete" }[
          request.method as "GET"
        ];
      const owns = row.owner === user;
      const refused = !owns && bug !== operation;
      if (bug === "nobody-reads" && operation === "retrieve") return refuse();
      if (operation === "retrieve") return refused ? refuse() : answer(200, show(row));
      if (operation === "delete") {
        if (!refused || bug === "delete-anyway") rows.delete(row.id);
        return refused ? refuse() : answer(204);
      }
      if (!refused || (bug === "update-anyway" && operation === "update")) {
        Object.assign(row, operation === "pin" ? { pinned: true } : { text: input.text });
      }
      return refused ? refuse() : answer(200, show(row));
    },
  };
  return { transport, rows, calls };
}

const personas = { ada: auth.bearer("ada"), ben: auth.bearer("ben"), admin: auth.bearer("admin") };
const config = resolveConfig({
  platforms: {
    admin: { baseUrl: "http://api.test", auth: personas.admin },
  },
  access: defineAccess({ platform: "admin", personas }),
});
const snakeConfig = resolveConfig({
  platforms: {
    admin: { baseUrl: "http://api.test", auth: personas.admin, requestKeys: "snake" },
  },
  access: defineAccess({ platform: "admin", personas }),
});
const NAMED = { owner: "ada", other: "ben" } as const;

async function run(
  api: ReturnType<typeof notesApi>,
  options: CrudSuiteOptions<NotesDefinition> = { ownership: NAMED },
  resolved = config,
) {
  const session = createSession(
    resolved,
    { notes },
    { transport: api.transport, run: createRunContext({ runId: "own1", workerIndex: 0 }) },
  );
  const plan = crudSuite(notes, { actions: [pin], ...options });
  const results = await runPlan(plan, session, { grep: /ownership/ });
  await session.close();
  return {
    failed: results
      .filter((result) => result.status === "failed")
      .map((result) => [
        result.id.replace("notes/ownership/", ""),
        String((result.error as Error).message),
      ]),
    cleanup: results.every((result) => result.cleanup?.ok),
    count: results.length,
  };
}

describe("crudSuite ownership", () => {
  it("tries every operation and action but create, tagged access", () => {
    const planned = planCases(crudSuite(notes, { actions: [pin], ownership: NAMED })).filter(
      ({ id }) => id.includes("/ownership/"),
    );
    expect(planned.map(({ titlePath }) => titlePath.at(-1))).toEqual([
      "retrieve denied to another user",
      "table hides it from another user",
      "update denied to another user",
      "patch denied to another user",
      "delete denied to another user",
      "pin denied to another user",
    ]);
    expect(planned.every(({ tags }) => tags.includes("access"))).toBe(true);
  });

  it.each([404, 403])("passes an API that refuses with %i, and leaves nothing", async (status) => {
    const api = notesApi(undefined, { status });
    const before = api.rows.size;
    const { failed, cleanup, count } = await run(api);
    expect(failed).toEqual([]);
    expect(count).toBe(6);
    expect(cleanup).toBe(true);
    expect(api.rows.size).toBe(before);
  });

  it.each([
    ["retrieve", "retrieve-denied-to-another-user", /does not own notes \d+ could retrieve it/],
    ["update", "update-denied-to-another-user", /does not own notes \d+ could update it/],
    ["patch", "patch-denied-to-another-user", /does not own notes \d+ could patch it/],
    ["delete", "delete-denied-to-another-user", /does not own notes \d+ could delete it/],
    ["pin", "pin-denied-to-another-user", /does not own notes \d+ could pin it/],
    ["table", "table-hides-it-from-another-user", /table shows notes \d+ to a user who does not/],
    [
      "update-anyway",
      "update-denied-to-another-user",
      /update answered another user 404, but changed notes \d+ anyway \(text\)/,
    ],
    [
      "delete-anyway",
      "delete-denied-to-another-user",
      /delete answered another user 404, but the owner can no longer read/,
    ],
  ] as const)(
    "catches an API whose %s has a hole, and only that case",
    async (bug, id, message) => {
      const { failed, cleanup } = await run(notesApi(bug));
      expect(failed).toEqual([[id, expect.stringMatching(message)]]);
      expect(cleanup).toBe(true);
    },
  );

  it("does not pass because nobody can read the record, or the list shows it to no one", async () => {
    const unread = await run(notesApi("nobody-reads"));
    expect(unread.failed.map(([id]) => id)).toEqual([
      "retrieve-denied-to-another-user",
      "update-denied-to-another-user",
      "patch-denied-to-another-user",
      "delete-denied-to-another-user",
      "pin-denied-to-another-user",
    ]);
    expect(unread.failed[0]?.[1]).toMatch(/would prove nothing/);
    const empty = await run(notesApi("empty-table"));
    expect(empty.failed).toEqual([
      ["table-hides-it-from-another-user", expect.stringMatching(/would prove nothing/)],
    ]);
  });

  it("orders the table by the API's own name for the field", async () => {
    const api = notesApi();
    const orders: (string | null)[] = [];
    const send = api.transport.send;
    const transport: Transport = {
      send: (request) => {
        const { searchParams } = new URL(request.url);
        if (searchParams.has("page")) orders.push(searchParams.get("ordering"));
        return send(request);
      },
    };
    const table = { query: () => ({ ordering: "-createdAt" }) };
    const { failed } = await run({ ...api, transport }, { ownership: NAMED, table }, snakeConfig);
    expect(failed).toEqual([]);
    expect(new Set(orders)).toEqual(new Set(["-created_at"]));
  });

  it("reports the leak, not that the leaked record does not match its schema", async () => {
    const api = notesApi("retrieve");
    const strict = defineResource({
      ...notes,
      retrieve: { response: z.object({ id: z.number(), owner: z.literal("ada").optional() }) },
    });
    const session = createSession(config, { strict }, { transport: api.transport });
    const [result] = await runPlan(crudSuite(strict, { ownership: NAMED }), session, {
      grep: /ownership › retrieve|ownership.*retrieve/,
    });
    expect(String(result?.error)).toMatch(/could retrieve it/);
  });

  it("deletes as the owner what the default account may not see", async () => {
    const api = notesApi();
    const before = api.rows.size;
    await run(api, { ownership: { ...NAMED, operations: ["retrieve"] } });
    expect(api.rows.size).toBe(before);
    expect(api.calls).toContain("ada DELETE /notes/7");
  });

  it("takes other refusals, and a record made another way", async () => {
    const api = notesApi(undefined, { status: 410 });
    expect((await run(api)).failed.length).toBeGreaterThan(0);
    const made: string[] = [];
    const { failed } = await run(notesApi(undefined, { status: 410 }), {
      ownership: {
        ...NAMED,
        operations: ["retrieve", "update"],
        denied: 410,
        record: async (_context, owner) => {
          made.push(owner.persona ?? "");
          return (await owner.client(notes).create({ text: "assigned" }, { expect: 201 })).body;
        },
      },
    });
    expect(failed).toEqual([]);
    expect(made).toEqual(["ada", "ada"]);
  });

  it("refuses options that would test nothing", () => {
    const suite =
      (ownership: object, resource = notes as never) =>
      () =>
        crudSuite(resource, { ownership } as never);
    expect(suite({ owner: "ada", other: "ada" })).toThrow(/are both "ada"/);
    expect(suite({ operations: ["create"] })).toThrow(/a create makes a new one/);
    expect(suite({ operations: ["publish"] })).toThrow(/ownership "publish" is not an operation/);
    expect(suite({ onwer: "ada" })).toThrow(/did you mean `owner`/);
    const readOnly = defineResource({ platform: "admin", path: "/notes", retrieve: true });
    expect(suite({}, readOnly as never)).toThrow(/has no "create"/);
  });
});

describe("ownership with provisioned users", () => {
  const savedViews = defineResource({
    platform: "admin",
    path: "/saved-views",
    table: { search: ["name"], pagination: true },
    retrieve: true,
    create: true,
    update: true,
    patch: true,
    delete: true,
    sample: ({ unique }) => ({ name: unique("view"), section: "products" }),
  });
  const setup = () => {
    const app = createApp();
    const resolved = resolveConfig(defineConfig({ ...baseConfig, access }), {
      env: { ADMIN_EMAIL: DEMO_USERS.admin.email, ADMIN_PASSWORD: DEMO_USERS.admin.password },
    });
    const session = createSession(
      resolved,
      { savedViews, roles, users },
      { transport: fetchTransport({ fetch: async (request) => app.fetch(request) }) },
    );
    return { app, session };
  };

  it("makes two users with the same permissions, once, and removes everything", async () => {
    const { app, session } = setup();
    const before = [app.store.users.size, app.store.roles.size];
    stats.provisioned = 0;
    const results = await runPlan(crudSuite(savedViews, { ownership: true }), session, {
      grep: /ownership/,
    });
    expect(results.map(({ status, error }) => [status, error])).toEqual(
      results.map(() => ["passed", undefined]),
    );
    expect(results).toHaveLength(5);
    expect(stats.provisioned).toBe(2);
    expect((await session.close()).ok).toBe(true);
    expect(app.store.savedViews.size).toBe(0);
    expect([app.store.users.size, app.store.roles.size]).toEqual(before);
  });

  it("gives another user for another name, and the same for the same", async () => {
    const { session } = setup();
    const test = session.test();
    const me = async (user?: string) => {
      const actor = await test.as(["roles.view"], user === undefined ? {} : { user });
      return ((await actor.http().get("/auth/me", { expect: 200 })).body as { email: string })
        .email;
    };
    const [ada, again, ben, unnamed] = [
      await me("ada"),
      await me("ada"),
      await me("ben"),
      await me(),
    ];
    expect(ada).toBe(again);
    expect(new Set([ada, ben, unnamed]).size).toBe(3);
    await expect(test.as("viewer" as never, { user: "ada" })).rejects.toThrow(
      /goes with a list of permissions/,
    );
    await session.close();
  });
});
