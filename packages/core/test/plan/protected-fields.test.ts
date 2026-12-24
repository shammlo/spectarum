import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  auth,
  type CrudSuiteOptions,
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

const Member = z.object({
  id: z.number(),
  name: z.string(),
  role: z.enum(["member", "admin"]),
  verified: z.boolean(),
  credits: z.number(),
  createdAt: z.string(),
  avatarUrl: z.string().nullable(),
  // Neither is a plain value: not tried.
  tags: z.array(z.string()),
  kind: z.literal("member"),
});
const members = defineResource({
  platform: "admin",
  path: "/members",
  retrieve: { response: Member },
  create: { body: z.object({ name: z.string() }) },
  update: true,
  patch: true,
  delete: true,
  sample: ({ unique }) => ({ name: unique("member") }),
});
type MemberDefinition = typeof members extends Resource<infer TDef> ? TDef : never;

interface Options {
  /** Fields a request may set though it should not, per method. */
  readonly holes?: Partial<Record<"POST" | "PUT" | "PATCH", readonly string[]>>;
  /** What a request with a field it does not know is answered: ignored, or refused. */
  readonly unknown?: "ignore" | "refuse";
  /** Answers with what was sent, whatever it stores. */
  readonly echo?: boolean;
  /** Refuses every update. */
  readonly broken?: boolean;
  /** Only this token may set the holes. */
  readonly onlyFor?: string;
  /** The API's error on a value of `role` it does not like. */
  readonly judges?: boolean;
}

/** Members, whose name is all a request may set. */
function membersApi(options: Options = {}) {
  const rows = new Map<number, Record<string, unknown>>();
  let next = 1;
  const transport: Transport = {
    async send(request) {
      const url = new URL(request.url);
      const answer = (status: number, body?: unknown) => ({
        status,
        headers: { "content-type": "application/json" },
        body: body === undefined ? "" : JSON.stringify(body),
      });
      const id = Number(url.pathname.split("/")[2]);
      if (url.pathname === "/secrets") {
        return answer(
          200,
          [...rows.values()].map((row) => ({ id: row.id, isStaff: row.isStaff === true })),
        );
      }
      const row = rows.get(id);
      if (request.method !== "POST" && !row) return answer(404, { detail: "Not found." });
      const shown = ({ isStaff: _, ...rest }: Record<string, unknown>) => rest;
      if (request.method === "GET") return answer(200, shown(row ?? {}));
      if (request.method === "DELETE") {
        rows.delete(id);
        return answer(204);
      }
      if (options.broken && request.method !== "POST") return answer(422, { detail: "No." });
      const input = JSON.parse(String(request.body)) as Record<string, unknown>;
      const extra = Object.keys(input).filter((key) => key !== "name");
      if (options.judges && "role" in input) {
        return answer(422, { role: ['"admin" is not a valid choice.'] });
      }
      if (options.unknown === "refuse" && extra.length > 0) {
        return answer(422, { [extra[0] as string]: ["This field is not allowed."] });
      }
      const allowed =
        options.onlyFor === undefined ||
        request.headers.authorization === `Bearer ${options.onlyFor}`;
      const open = allowed ? (options.holes?.[request.method as "POST"] ?? []) : [];
      const made = {
        id: next,
        role: "member",
        verified: false,
        credits: 10,
        createdAt: "2026-05-04T10:00:00.000Z",
        avatarUrl: null,
        tags: [],
        kind: "member",
        ...row,
        name: input.name,
        ...Object.fromEntries(open.filter((key) => key in input).map((key) => [key, input[key]])),
      };
      if (!row) next++;
      else rows.delete(id);
      rows.set(Number(made.id), made);
      return answer(row ? 200 : 201, { ...shown(made), ...(options.echo && input) });
    },
  };
  return { transport, rows };
}

const personas = { admin: auth.bearer("admin"), member: auth.bearer("member") };
const config = resolveConfig({
  platforms: { admin: { baseUrl: "http://api.test", auth: personas.admin } },
  access: defineAccess({ platform: "admin", personas }),
});

async function run(
  api: ReturnType<typeof membersApi>,
  protectedFields: CrudSuiteOptions<MemberDefinition>["protectedFields"] = true,
) {
  const session = createSession(
    config,
    { members },
    { transport: api.transport, run: createRunContext({ runId: "prot1", workerIndex: 0 }) },
  );
  const results = await runPlan(crudSuite(members, { protectedFields }), session, {
    grep: /protected fields/,
  });
  await session.close();
  return results
    .filter((result) => result.status === "failed")
    .map((result) => [
      result.id.replace("members/protected-fields/", ""),
      String((result.error as Error).message),
    ]);
}

const FIELDS = ["id", "role", "verified", "credits", "createdat", "avatarurl"];

describe("crudSuite protectedFields", () => {
  it("tries what a response has and the body does not, on every write", () => {
    const ids = planCases(crudSuite(members, { protectedFields: true }))
      .filter(({ id }) => id.includes("/protected-fields/"))
      .map(({ id, tags }) => {
        expect(tags).toContain("access");
        return id.replace("members/protected-fields/", "");
      });
    expect(ids).toEqual(
      ["create", "update", "patch"].flatMap((operation) =>
        FIELDS.map((field) => `${operation}-does-not-set-${field}`),
      ),
    );
  });

  it.each(["ignore", "refuse"] as const)(
    "passes an API that would %s them, and leaves nothing",
    async (unknown) => {
      const api = membersApi({ unknown });
      expect(await run(api)).toEqual([]);
      expect(api.rows.size).toBe(0);
    },
  );

  it("judges what is stored, not a response that repeats the request", async () => {
    expect(await run(membersApi({ echo: true }), { except: ["id"] })).toEqual([]);
  });

  it.each([
    ["POST", "create", "role", '"admin"'],
    ["POST", "create", "verified", "true"],
    ["POST", "create", "createdAt", '"2001-02-03T04:05:06.000Z"'],
    ["PUT", "update", "credits", "17"],
    ["PUT", "update", "avatarUrl", '"sp-'],
    ["PATCH", "patch", "role", '"admin"'],
  ] as const)("catches a %s that sets a field: %s %s", async (method, operation, field, value) => {
    const api = membersApi({ holes: { [method]: [field] } });
    const failed = await run(api);
    expect(failed.map(([id]) => id)).toEqual([`${operation}-does-not-set-${field.toLowerCase()}`]);
    expect(failed[0]?.[1]).toContain(`${operation} let the request set ${field} to ${value}`);
    expect(api.rows.size).toBe(0);
  });

  it("cleans up a record that a request gave another id", async () => {
    const api = membersApi({ holes: { POST: ["id"], PUT: ["id"] } });
    const failed = await run(api);
    expect(failed.map(([id]) => id)).toEqual(["create-does-not-set-id", "update-does-not-set-id"]);
    expect(api.rows.size).toBe(0);
  });

  it("does not take a refusal of the value for a refusal of the field", async () => {
    const failed = await run(membersApi({ judges: true }), { operations: ["patch"] });
    expect(failed.map(([id]) => id)).toEqual(["patch-does-not-set-role"]);
    expect(failed[0]?.[1]).toMatch(/refused this value of role, not the field \(invalid_choice\)/);
  });

  it("does not pass because the request fails anyway", async () => {
    const failed = await run(membersApi({ broken: true }), { operations: ["update"] });
    expect(failed).toHaveLength(FIELDS.length);
    expect(failed[0]?.[1]).toMatch(/fails without id too, so refusing id would prove nothing/);
  });

  it("sends as someone else, when the default account may set the field", async () => {
    const holes = { PATCH: ["role"] };
    const only = { operations: ["patch"] } as const;
    expect(await run(membersApi({ holes, onlyFor: "admin" }), only)).toHaveLength(1);
    expect(await run(membersApi({ holes, onlyFor: "admin" }), { ...only, as: "member" })).toEqual(
      [],
    );
    expect(
      await run(membersApi({ holes, onlyFor: "member" }), { ...only, as: "member" }),
    ).toHaveLength(1);
  });

  it("tries a field no response shows, and needs a way to read it", async () => {
    const holes = { POST: ["isStaff"] };
    const fields = { isStaff: true };
    const only = { operations: ["create"], except: ["id"] } as const;
    const blind = await run(membersApi({ holes }), { ...only, fields });
    expect(blind.map(([id]) => id)).toEqual(["create-does-not-set-isstaff"]);
    expect(blind[0]?.[1]).toMatch(/no response shows members's isStaff/);

    const read: Extract<CrudSuiteOptions<MemberDefinition>["protectedFields"], object>["read"] =
      async ({ http }, record) => {
        const { body } = await http("admin").get("/secrets", { expect: 200 });
        return (body as { id: number }[]).find((row) => row.id === record.id) ?? {};
      };
    const seen = await run(membersApi({ holes }), { ...only, fields, read });
    expect(seen[0]?.[1]).toMatch(/create let the request set isStaff to true/);
    expect(await run(membersApi(), { ...only, fields, read })).toEqual([]);
  });

  it("takes the suite's value, and says when it is the one the field has anyway", async () => {
    const same = await run(membersApi(), { operations: ["create"], fields: { role: "member" } });
    expect(same.map(([id]) => id)).toEqual(["create-does-not-set-role"]);
    expect(same[0]?.[1]).toMatch(/is "member" without being sent/);
    const made = await run(membersApi({ holes: { POST: ["credits"] } }), {
      operations: ["create"],
      fields: { credits: async () => 5000 },
    });
    expect(made[0]?.[1]).toMatch(/set credits to 5000/);
  });

  it("refuses options that would test nothing", () => {
    const suite =
      (protectedFields: object | true, resource: unknown = members) =>
      () =>
        crudSuite(resource as Resource, { protectedFields } as never);
    expect(suite({ except: ["rol"] })).toThrow(/names "rol", which no response has/);
    expect(suite({ fields: { name: "x" } })).toThrow(/"name" is in the body of create and update/);
    expect(suite({ operations: ["delete"] })).toThrow(/"delete" is not a create, update or patch/);
    expect(suite({ feilds: {} })).toThrow(/did you mean `fields`/);
    const bare = { platform: "admin", path: "/bare", create: true } as const;
    expect(suite(true, defineResource(bare))).toThrow(/needs the record's fields/);
    expect(suite(true, defineResource({ ...bare, retrieve: { response: Member } }))).toThrow(
      /what create accepts is not known/,
    );
    expect(suite({ fields: { role: "admin" } }, defineResource(bare))).not.toThrow();
  });
});
