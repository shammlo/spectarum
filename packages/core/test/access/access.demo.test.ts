import { createApp } from "@spectarum-examples/demo-api";
import { DEMO_USERS } from "@spectarum-examples/demo-api/credentials";
import { describe, expect, it } from "vitest";
import {
  ConfigError,
  createSession,
  defineAccess,
  defineConfig,
  defineResource,
  fetchTransport,
  resolveConfig,
} from "../../src/index.js";
import { createRunContext } from "../../src/internal.js";
import { config as baseConfig, Category, CategoryCreate } from "../resources/fixtures.js";
import { access, roles, stats, users } from "./fixtures.js";

const categories = defineResource({
  platform: "admin",
  path: "/categories",
  list: { permission: "categories.view" },
  retrieve: { response: Category },
  create: { body: CategoryCreate, permission: "categories.add" },
  update: true,
  patch: true,
  delete: { permission: "categories.delete" },
  sample: ({ unique }) => ({ name: unique("category") }),
});

function setup() {
  const app = createApp();
  const resolved = resolveConfig(defineConfig({ ...baseConfig, access }), {
    env: { ADMIN_EMAIL: DEMO_USERS.admin.email, ADMIN_PASSWORD: DEMO_USERS.admin.password },
  });
  const transport = fetchTransport({ fetch: (request) => Promise.resolve(app.fetch(request)) });
  const run = createRunContext({ runId: "acc1", workerIndex: 0 });
  const session = createSession(resolved, { categories, roles, users }, { transport, run });
  const counts = (): [number, number, number] => [
    app.store.roles.size,
    app.store.users.size,
    app.store.categories.size,
  ];
  return { app, session, counts };
}

describe("access", () => {
  it("acts as a user with exactly the given permissions", async () => {
    const { session } = setup();
    const test = session.test();
    const viewer = await test.as(["categories.view"]);
    expect(viewer.permissions).toEqual(["categories.view"]);

    await viewer.client(categories).list({ expect: 200 });
    await viewer.client(categories).create({ name: "Nope" }, { expect: 403 });
    const me = await viewer.http().get("/auth/me", { expect: 200 });
    expect((me.body as { permissions: string[] }).permissions).toEqual(["categories.view"]);
    await test.close();
    await session.close();
  });

  it("signs in with given credentials through access.login", async () => {
    const { session, counts } = setup();
    const before = counts();
    const test = session.test();
    const admin = await test.as({
      email: DEMO_USERS.admin.email,
      password: DEMO_USERS.admin.password,
    });
    const me = await admin.http().get("/auth/me", { expect: 200 });
    expect((me.body as { email: string }).email).toBe(DEMO_USERS.admin.email);
    expect(counts()).toEqual(before); // no user provisioned

    const stranger = await test.as({ email: "nobody@example.com", password: "wrong-password" });
    await expect(stranger.http().get("/auth/me")).rejects.toThrow();
    await test.close();
    await session.close();
  });

  it("provisions once per permission set per worker, and removes the users at close", async () => {
    const { session, counts } = setup();
    const before = counts();
    stats.provisioned = 0;

    const first = session.test();
    await first.as(["categories.view", "categories.add"]);
    await first.as(["categories.add", "categories.view", "categories.add"]); // same set
    await first.close();
    const second = session.test();
    await second.as(["categories.add", "categories.view"]);
    await second.as(["categories.view"]);
    await second.close();

    expect(stats.provisioned).toBe(2);
    expect(counts()).toEqual([before[0] + 2, before[1] + 2, before[2]]);
    const report = await session.close();
    expect(report.ok).toBe(true);
    expect(report.results.map((r) => r.label.split(" ")[0])).toEqual([
      "users",
      "roles",
      "users",
      "roles",
    ]);
    expect(counts()).toEqual(before);
  });

  it("deletes what a user created with the default credentials", async () => {
    const { session, counts } = setup();
    const before = counts();
    const test = session.test();
    const adder = await test.as(["categories.add"]); // cannot delete
    await adder.client(categories).create({ name: test.run.unique("c") }, { expect: 201 });
    const report = await test.close();
    expect(report.ok).toBe(true);
    await session.close();
    expect(counts()).toEqual(before);
  });

  it("lists every permission once per worker", async () => {
    const { session } = setup();
    const all = await session.test().allPermissions();
    expect(all).toContain("products.add");
    expect([...all]).toEqual([...all].sort());
    expect(await session.allPermissions()).toBe(all);
    await session.close();
  });

  it("explains a missing access definition and an unknown platform", async () => {
    const app = createApp();
    const env = { ADMIN_EMAIL: "a", ADMIN_PASSWORD: "b" };
    const session = createSession(
      resolveConfig(baseConfig, { env }),
      {},
      {
        transport: fetchTransport({ fetch: (request) => Promise.resolve(app.fetch(request)) }),
      },
    );
    await expect(session.test().as(["x"])).rejects.toThrow(
      "Permission tests need `access` in the config",
    );
    expect(() =>
      resolveConfig(defineConfig({ ...baseConfig, access: { ...access, platform: "web" } }), {
        env,
      }),
    ).toThrow(ConfigError);
    expect(() => defineAccess({ platform: "", permissions: [] } as never)).toThrow(
      "defineAccess: `platform` must name a platform; `provision` must be a function; `login` must be a function.",
    );
  });

  it("takes each operation's permission where the operation is written", () => {
    expect(() =>
      defineResource({ platform: "admin", path: "/x", list: true, permissions: {} } as never),
    ).toThrow("/x: unknown option `permissions`. Known: platform, path,");
    expect(() =>
      defineResource({ platform: "admin", path: "/x", list: { permission: [] } }),
    ).toThrow("list on /x: permission: give a permission or a non-empty list of them.");
    const x = defineResource({ platform: "admin", path: "/x", list: { permission: "x.view" } });
    expect(x.operations.list?.permission).toEqual(["x.view"]);
  });
});
