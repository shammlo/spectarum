import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  type CrudSuiteOptions,
  createSession,
  crudSuite,
  defineResource,
  type Resource,
  resolveConfig,
  runPlan,
  type Transport,
} from "../../src/index.js";
import { createRunContext, planCases } from "../../src/internal.js";

const Body = z.object({
  name: z.string().min(1).max(50),
  sku: z.string().min(3).max(60).meta({ unique: true }),
  price: z.number().min(0).lt(1000),
  packs: z.int().min(5).max(98).multipleOf(4),
  address: z.object({ city: z.string().max(45) }).optional(),
  secret: z
    .string()
    .min(8)
    .max(20)
    .meta({ password: { uppercase: true, digits: true } }),
  // Nothing to try, or no value of ours is sure to fit.
  note: z.string(),
  mail: z.email().max(90),
  code: z
    .string()
    .regex(/^[A-Z]+$/)
    .max(9),
  size: z.enum(["s", "m"]),
  country: z.string().max(30).meta({ static: "IQ" }),
});
const items = defineResource({
  platform: "admin",
  path: "/items",
  retrieve: true,
  create: { body: Body },
  update: true,
  patch: { body: z.object({ price: z.number().min(0).optional() }) },
  delete: true,
  sample: ({ unique }) => ({
    name: "Lamp",
    sku: unique("sku"),
    price: 5,
    packs: 8,
    secret: "Passw0rdX",
    note: "n",
    mail: "a@example.test",
    code: "ABC",
    size: "s",
    country: "IQ",
  }),
});
type Items = typeof items extends Resource<infer TDef> ? TDef : never;

interface Options {
  /** The longest name it takes, and the lowest price. */
  readonly most?: number;
  readonly least?: number;
  /** Stores only this many characters of a name. */
  readonly cuts?: number;
}

function itemsApi({ most = 50, least = 0, cuts }: Options = {}) {
  const rows = new Map<number, Record<string, unknown>>();
  const sent: Record<string, unknown>[] = [];
  let next = 1;
  const transport: Transport = {
    async send(request) {
      const id = Number(new URL(request.url).pathname.split("/")[2]);
      const answer = (status: number, body?: unknown) => ({
        status,
        headers: {},
        body: body === undefined ? "" : JSON.stringify(body),
      });
      const shown = ({ secret: _, ...row }: Record<string, unknown>) => row;
      if (request.method === "GET") {
        const row = rows.get(id);
        return row ? answer(200, shown(row)) : answer(404, {});
      }
      if (request.method === "DELETE") return answer(rows.delete(id) ? 204 : 404);
      const input = JSON.parse(String(request.body)) as Record<string, unknown>;
      sent.push(input);
      if (typeof input.name === "string" && input.name.length > most) {
        return answer(422, { name: ["Too long."] });
      }
      if (typeof input.price === "number" && input.price < least) {
        return answer(422, { price: ["Too low."] });
      }
      if (cuts !== undefined && typeof input.name === "string")
        input.name = input.name.slice(0, cuts);
      const row = { ...rows.get(id), ...input, id: id || next++ };
      rows.set(row.id, row);
      return answer(id ? 200 : 201, shown(row));
    },
  };
  return { transport, rows, sent };
}

const config = resolveConfig({ platforms: { admin: { baseUrl: "http://api.test" } } });

async function run(
  options: Options = {},
  boundaries: CrudSuiteOptions<Items>["boundaries"] = true,
) {
  const api = itemsApi(options);
  const session = createSession(
    config,
    { items },
    { transport: api.transport, run: createRunContext({ runId: "bound1", workerIndex: 0 }) },
  );
  const results = await runPlan(crudSuite(items, { boundaries }), session, { grep: /boundaries/ });
  await session.close();
  expect(api.rows.size).toBe(0);
  return {
    sent: api.sent,
    failed: results
      .filter(({ status }) => status === "failed")
      .map(({ titlePath, error }) => [titlePath.at(-1), String((error as Error).message)]),
  };
}

const titles = (resource: Resource, boundaries: unknown = true) =>
  planCases(crudSuite(resource, { boundaries } as never))
    .filter(({ id }) => id.includes("/boundaries/"))
    .map(({ titlePath }) => titlePath.at(-1));

describe("crudSuite boundaries", () => {
  it("tries each limit a value can be made for, where a body states it", () => {
    expect(titles(items as Resource)).toEqual([
      "create accepts name of 1 character",
      "create accepts name of 50 characters",
      // A unique value of 3 characters could not be kept apart from another test's.
      "create accepts sku of 60 characters",
      "create accepts price of 0",
      "create accepts price of 999.99",
      "create accepts packs of 8",
      "create accepts packs of 96",
      "create accepts address.city of 45 characters",
      "create accepts secret of 8 characters",
      "create accepts secret of 20 characters",
      "patch accepts price of 0",
    ]);
    expect(titles(items as Resource, { operations: ["update"], fields: ["price"] })).toEqual([
      "update accepts price of 0",
      "update accepts price of 999.99",
    ]);
    expect(titles(items as Resource, { except: ["name", "address", "secret", "price"] })).toEqual([
      "create accepts sku of 60 characters",
      "create accepts packs of 8",
      "create accepts packs of 96",
    ]);
  });

  it("passes an API that keeps its limits, with values exactly at them", async () => {
    const { failed, sent } = await run();
    expect(failed).toEqual([]);
    const lengths = (field: string) => sent.map((body) => String(body[field] ?? "").length);
    expect(lengths("name")).toEqual(expect.arrayContaining([1, 50]));
    expect(lengths("sku")).toContain(60);
    expect(sent.map(({ address }) => (address as { city?: string })?.city?.length)).toContain(45);
    // Marked, so a leftover can be found.
    expect(sent.find(({ name }) => String(name).length === 50)?.name).toMatch(/^sp-bound1-/);
  });

  it("catches a limit that is off by one", async () => {
    expect((await run({ most: 49 })).failed).toEqual([
      [
        "create accepts name of 50 characters",
        expect.stringMatching(
          /create refused name of 50 characters, which the schema of its body allows/,
        ),
      ],
    ]);
    const low = await run({ least: 0.01 });
    expect(low.failed.map(([title]) => title)).toEqual([
      "create accepts price of 0",
      "patch accepts price of 0",
    ]);
  });

  it("catches a value stored cut short", async () => {
    expect((await run({ cuts: 40 })).failed).toEqual([
      [
        "create accepts name of 50 characters",
        expect.stringMatching(/accepted name of 50 characters, but stored only 40 of them/),
      ],
    ]);
  });

  it("leaves out fields another record fills, and names a union's branch", () => {
    const groups = defineResource({ platform: "admin", path: "/groups", create: true });
    const members = defineResource({
      platform: "admin",
      path: "/members",
      dependsOn: { groupId: groups },
      create: {
        body: z.discriminatedUnion("type", [
          z.object({ type: z.literal("person"), groupId: z.int().min(1), age: z.int().min(18) }),
          z.object({ type: z.literal("firm"), groupId: z.int().min(1), vat: z.string().max(12) }),
        ]),
      },
    });
    expect(titles(members as Resource)).toEqual([
      "create accepts age of 18 when type is person",
      "create accepts vat of 12 characters when type is firm",
    ]);
  });

  it("refuses options that would test nothing", () => {
    const suite =
      (boundaries: unknown, resource = items as Resource) =>
      () =>
        crudSuite(resource, { boundaries } as never);
    expect(suite({ fields: ["nmae"] })).toThrow(/no body has a field "nmae"/);
    expect(suite({ operations: ["delete"] })).toThrow(/"delete" is not a create, update or patch/);
    expect(suite({ feilds: [] })).toThrow(/did you mean `fields`/);
    expect(suite({ fields: ["note"] })).toThrow(/no field has a limit to try/);
    const bare = defineResource({ platform: "admin", path: "/bare", create: true });
    expect(suite(true, bare as Resource)).toThrow(/no field has a limit to try/);
  });
});
