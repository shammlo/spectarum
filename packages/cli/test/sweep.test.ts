import { join } from "node:path";
import { createRunContext, generateRunId } from "@spectarum/core/internal";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { demoApi } from "./demo-api.js";
import { examples, run } from "./helpers.js";

const qa = join(examples, "demo-qa");
const api = demoApi();
const HOUR = 3_600_000;

let headers: Record<string, string>;
let made: number[];

async function send(method: string, path: string, body?: unknown): Promise<Response> {
  return fetch(`${api.url}/api/v1${path}`, {
    method,
    headers: { ...headers, "content-type": "application/json" },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
}

/** A category as a run started that long ago would have left it. */
async function leave(name: string): Promise<number> {
  const response = await send("POST", "/categories", { name });
  expect(response.status).toBe(201);
  const { data } = (await response.json()) as { data: { id: number } };
  made.push(data.id);
  return data.id;
}
const exists = async (id: number) => (await send("GET", `/categories/${id}`)).status === 200;
/** A value as `unique()` makes it in that run: a run id is not written in it as it is. */
const marked = (runId: string, label: string) =>
  createRunContext({ runId, workerIndex: 0 }).unique(label);
const runFrom = (hoursAgo: number) => generateRunId(Date.now() - hoursAgo * HOUR);

beforeEach(async () => {
  headers = {};
  made = [];
  const login = await send("POST", "/auth/login", {
    email: api.env.ADMIN_EMAIL,
    password: api.env.ADMIN_PASSWORD,
  });
  const { access_token: token } = (await login.json()) as { access_token: string };
  headers = { authorization: `Bearer ${token}` };
});
afterEach(async () => {
  for (const id of made) await send("DELETE", `/categories/${id}`);
});

const sweep = (...args: string[]) =>
  run(qa, ["sweep", "--resource", "categories", ...args], api.env);

describe("spectarum sweep", () => {
  it("lists old leftovers, says where, and deletes nothing", async () => {
    const name = marked(runFrom(3), "lamp");
    const old = await leave(name);
    api.requests.length = 0;
    const { code, out } = await sweep();
    expect(code).toBe(0);
    expect(out).toBe(
      [
        `admin (${api.url}): records left by test runs started over 1h ago`,
        "",
        `  categories ${old}  ${name}`,
        "",
        "1 record found. Nothing was deleted: add --delete.",
      ].join("\n"),
    );
    expect(await exists(old)).toBe(true);
    expect(api.requests.filter((request) => request.startsWith("DELETE"))).toEqual([]);
  });

  it("deletes them with --delete, and leaves a recent run's and yours alone", async () => {
    const old = await leave(marked(runFrom(3), "lamp"));
    const recent = await leave(marked(runFrom(0.2), "lamp"));
    const yours = await leave("Lamps");
    const { code, out } = await sweep("--delete");
    expect(code).toBe(0);
    expect(out).toContain("1 record deleted.");
    expect(await exists(old)).toBe(false);
    expect(await exists(recent)).toBe(true);
    expect(await exists(yours)).toBe(true);
    expect((await sweep("--delete")).out).toContain("Nothing left behind.");
  });

  it("takes another age, and one run's records however recent", async () => {
    const id = runFrom(0.2);
    const recent = await leave(marked(id, "lamp"));
    const other = await leave(marked(runFrom(0.2), "chair"));
    expect((await sweep("--older-than", "5m")).out).toContain("2 records found");
    expect((await sweep("--older-than", "1d")).out).toContain("Nothing left behind.");
    const { out } = await sweep("--run", id, "--delete");
    expect(out).toContain(`records left by run ${id}\n`);
    expect(out).toContain("1 record deleted.");
    expect(await exists(recent)).toBe(false);
    expect(await exists(other)).toBe(true);
  });

  it("reads every resource by default, and names those it cannot sweep", async () => {
    const { code, out } = await run(qa, ["sweep"], api.env);
    expect(code).toBe(0);
    expect(out).toContain(`admin (${api.url}), customer (${api.url}), partner (${api.url})`);
    expect(out).toMatch(/Not looked at: .*orderNotes \(its path needs parameters\)/);
  });

  it("prints JSON", async () => {
    const old = await leave(marked(runFrom(3), "lamp"));
    const report = JSON.parse((await sweep("--json")).out);
    expect(report).toMatchObject({ deleted: false, ok: true, results: [] });
    expect(report.found).toMatchObject([{ resource: "categories", id: old }]);
  });

  it("stops before reading anything when it is asked wrongly", async () => {
    api.requests.length = 0;
    const age = await sweep("--older-than", "soon");
    expect(age).toMatchObject({ code: 2 });
    expect(age.err).toContain("--older-than soon: write it as 30m, 2h or 1d");
    const name = await run(qa, ["sweep", "--resource", "categorys"], api.env);
    expect(name).toMatchObject({ code: 2 });
    expect(name.err).toContain("no such resource. There are categories, customers");
    expect(api.requests).toEqual([]);
  });

  it("fails with the reason when it cannot sign in, without the password", async () => {
    const { code, err } = await run(qa, ["sweep"], { ...api.env, ADMIN_PASSWORD: "wrong-sekret" });
    expect(code).toBe(1);
    expect(err).toMatch(/Login at \/auth\/login failed with 401/);
    expect(err).not.toContain("wrong-sekret");
  });
});
