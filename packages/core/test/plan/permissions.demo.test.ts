import { createApp } from "@spectarum-examples/demo-api";
import { DEMO_USERS } from "@spectarum-examples/demo-api/credentials";
import { describe, expect, it } from "vitest";
import {
  auth,
  type CaseResult,
  createSession,
  defineAccess,
  defineAction,
  defineConfig,
  defineResource,
  env,
  fetchTransport,
  resolveConfig,
  runPlan,
} from "../../src/index.js";
import { createRunContext, planCases } from "../../src/internal.js";
import { access, roles, users } from "../access/fixtures.js";
import {
  config as baseConfig,
  Category,
  CategoryCreate,
  Product,
  ProductCreate,
} from "../resources/fixtures.js";
import { crudSuite } from "./named.js";

const categories = defineResource({
  platform: "admin",
  path: "/categories",
  list: true,
  retrieve: { response: Category },
  create: { body: CategoryCreate },
  update: true,
  patch: true,
  delete: true,
  sample: ({ unique }) => ({ name: unique("category") }),
});
const products = defineResource({
  platform: "admin",
  path: "/products",
  list: { permission: "products.view" },
  retrieve: { response: Product, permission: "products.view" },
  create: { body: ProductCreate, permission: ["products.add", "categories.view"] },
  update: { permission: "products.change" },
  patch: true,
  delete: { permission: "products.delete" },
  dependsOn: { categoryId: categories },
  sample: ({ unique }) => ({ name: unique("lamp"), sku: unique().toUpperCase(), price: 49.9 }),
});
const publish = defineAction(products, "publish", {
  endpoint: "POST /:id/publish",
  response: Product,
  permission: "products.change",
});

function setup() {
  const app = createApp();
  const resolved = resolveConfig(defineConfig({ ...baseConfig, access }), {
    env: { ADMIN_EMAIL: DEMO_USERS.admin.email, ADMIN_PASSWORD: DEMO_USERS.admin.password },
  });
  const transport = fetchTransport({ fetch: (request) => Promise.resolve(app.fetch(request)) });
  const run = createRunContext({ runId: "perm1", workerIndex: 0 });
  const session = createSession(
    resolved,
    { categories, products, roles, users },
    { transport, run },
  );
  const counts = () => [
    app.store.categories.size,
    app.store.products.size,
    app.store.roles.size,
    app.store.users.size,
  ];
  return { session, counts };
}

function failures(results: readonly CaseResult[]): string[] {
  return results
    .filter((result) => result.status === "failed")
    .map((result) => `${result.id}: ${(result.error as Error).message}`);
}

describe("crudSuite permissions", () => {
  it("with anyOf, allows each permission alone and denies without all of them", async () => {
    const { session } = setup();
    // The demo's publish needs products.change: products.view alone must fail, which shows
    // each permission of the list is tried on its own.
    const release = defineAction(products, "release", {
      endpoint: "POST /:id/publish",
      response: Product,
      permission: { anyOf: ["products.change", "products.view"] },
    });
    const plan = crudSuite(products, {
      actions: [release],
      permissions: { operations: ["release"] },
    });
    const results = await runPlan(plan, session);
    expect(results.map((r) => [r.id, r.status])).toEqual([
      ["products/permissions/release-allowed-with-only-products-change", "passed"],
      ["products/permissions/release-allowed-with-only-products-view", "failed"],
      [
        "products/permissions/release-denied-without-any-of-products-change-products-view",
        "passed",
      ],
    ]);
    expect(String(results[1]?.error)).toMatch(/403/);
  });

  it("tests each named operation with only what it needs, and without each permission", async () => {
    const { session, counts } = setup();
    const before = counts();
    const plan = crudSuite(products, {
      create: true,
      retrieve: true,
      update: true,
      delete: true,
      actions: [publish],
      permissions: { operations: ["create", "retrieve", "update", "delete", "publish"] },
    });
    const ids = planCases(plan)
      .map((planned) => planned.id)
      .filter((id) => id.includes("/permissions/"));
    expect(ids).toEqual([
      "products/permissions/create-allowed-with-only-products-add-categories-view",
      "products/permissions/create-denied-without-products-add",
      "products/permissions/create-denied-without-categories-view",
      "products/permissions/retrieve-allowed-with-only-products-view",
      "products/permissions/retrieve-denied-without-products-view",
      "products/permissions/update-allowed-with-only-products-change",
      "products/permissions/update-denied-without-products-change",
      "products/permissions/delete-allowed-with-only-products-delete",
      "products/permissions/delete-denied-without-products-delete",
      "products/permissions/publish-allowed-with-only-products-change",
      "products/permissions/publish-denied-without-products-change",
    ]);

    const results = await runPlan(plan, session);
    expect(failures(results)).toEqual([]);
    expect(results.every((result) => result.cleanup?.ok)).toBe(true);
    const report = await session.close();
    expect(report.ok).toBe(true);
    expect(counts()).toEqual(before);
  });

  it("changes the record with a built payload, not the record as stored", async () => {
    const app = createApp();
    const resolved = resolveConfig(defineConfig({ ...baseConfig, access }), {
      env: { ADMIN_EMAIL: DEMO_USERS.admin.email, ADMIN_PASSWORD: DEMO_USERS.admin.password },
    });
    const sent: Record<string, unknown>[] = [];
    const transport = fetchTransport({
      fetch: async (request) => {
        if (request.method === "PUT" && /\/products\/\d+$/.test(new URL(request.url).pathname)) {
          sent.push((await request.clone().json()) as Record<string, unknown>);
        }
        return app.fetch(request);
      },
    });
    const run = createRunContext({ runId: "perm2", workerIndex: 0 });
    const session = createSession(
      resolved,
      { categories, products, roles, users },
      { transport, run },
    );
    const plan = crudSuite(products, { update: true, permissions: { operations: ["update"] } });
    const results = await runPlan(plan, session);
    expect(failures(results)).toEqual([]);
    await session.close();
    // The happy path, both permission cases and the unknown id: none sends the record's id or
    // what only the API sets.
    expect(sent).toHaveLength(4);
    for (const body of sent) {
      expect(Object.keys(body)).not.toContain("id");
      expect(Object.keys(body)).not.toContain("status");
    }
  });

  it("covers the named operations that have permissions when given true", () => {
    const ids = planCases(crudSuite(products, { list: true, delete: true, permissions: true }))
      .map((planned) => planned.id)
      .filter((id) => id.includes("/permissions/"));
    expect(ids).toEqual([
      "products/permissions/list-allowed-with-only-products-view",
      "products/permissions/list-denied-without-products-view",
      "products/permissions/delete-allowed-with-only-products-delete",
      "products/permissions/delete-denied-without-products-delete",
    ]);
  });

  it("fails when an operation needs more than the resource says", async () => {
    const { session } = setup();
    const understated = defineResource({
      ...products,
      list: true,
      retrieve: true,
      create: { body: ProductCreate, permission: "products.add" }, // the API also checks categories.view
      update: true,
      delete: true,
    });
    const results = await runPlan(
      crudSuite(understated, { permissions: { operations: ["create"] } }),
      session,
    );
    expect(results.map((result) => [result.id, result.status])).toEqual([
      ["products/permissions/create-allowed-with-only-products-add", "failed"],
      ["products/permissions/create-denied-without-products-add", "passed"],
    ]);
    expect(String(results[0]?.error)).toMatch(/403/);
    await session.close();
  });

  it("explains missing permissions", () => {
    expect(() => crudSuite(categories, { permissions: true })).toThrow(
      'crudSuite(categories): permission tests need a `permission` on an operation or action, e.g. `create: { permission: "categories.add" }`.',
    );
    expect(() => crudSuite(products, { permissions: { operations: ["patch"] } })).toThrow(
      "crudSuite(products): patch states no `permission`; add one to test it.",
    );
    expect(() => crudSuite(products, { permissions: { operations: ["publish"] } })).toThrow(
      'crudSuite(products): permissions "publish" is not an operation of the resource or an action in the suite (create, retrieve, list, update, patch, delete).',
    );
  });

  it("checks fixed personas against the statuses the suite expects", async () => {
    const app = createApp();
    const personaConfig = defineConfig({
      ...baseConfig,
      access: defineAccess({
        platform: "admin",
        personas: {
          viewer: auth.login({
            path: "/auth/login",
            credentials: { email: env("VIEWER_EMAIL"), password: env.secret("VIEWER_PASSWORD") },
          }),
        },
      }),
    });
    const resolved = resolveConfig(personaConfig, {
      env: {
        ADMIN_EMAIL: DEMO_USERS.admin.email,
        ADMIN_PASSWORD: DEMO_USERS.admin.password,
        VIEWER_EMAIL: DEMO_USERS.viewer.email,
        VIEWER_PASSWORD: DEMO_USERS.viewer.password,
      },
    });
    const transport = fetchTransport({ fetch: (request) => Promise.resolve(app.fetch(request)) });
    const session = createSession(resolved, { categories, products }, { transport });
    const before = [app.store.categories.size, app.store.products.size];

    const plan = crudSuite(products, {
      actions: [publish],
      personas: { viewer: { list: 200, retrieve: 200, create: 403, delete: [403], publish: 403 } },
    });
    const results = await runPlan(plan, session);
    expect(results.map((result) => result.id)).toEqual([
      "products/personas/viewer-list-answers-200",
      "products/personas/viewer-retrieve-answers-200",
      "products/personas/viewer-create-answers-403",
      "products/personas/viewer-delete-answers-403",
      "products/personas/viewer-publish-answers-403",
    ]);
    expect(failures(results)).toEqual([]);
    expect([app.store.categories.size, app.store.products.size]).toEqual(before);

    const test = session.test();
    await expect(test.as("auditor")).rejects.toThrow(
      'Unknown persona "auditor". Configured: viewer.',
    );
    await expect(test.as(["products.view"])).rejects.toThrow(
      "This config's `access` has only `personas`",
    );
    await session.close();
  });

  it("signs a persona in on a platform of its own, and refuses to use it on another", async () => {
    // The admin API under a second name stands for an API with users of its own.
    const app = createApp();
    const viewer = auth.login({
      path: "/auth/login",
      credentials: { email: env("VIEWER_EMAIL"), password: env.secret("VIEWER_PASSWORD") },
    });
    const { admin } = baseConfig.platforms;
    const config = defineConfig({
      ...baseConfig,
      platforms: { admin, shop: { ...admin, auth: undefined } },
      access: defineAccess({
        platform: "admin",
        personas: { shopper: { platform: "shop", auth: viewer }, viewer },
      }),
    } as never) as typeof baseConfig;
    const given = {
      ADMIN_EMAIL: DEMO_USERS.admin.email,
      ADMIN_PASSWORD: DEMO_USERS.admin.password,
      VIEWER_EMAIL: DEMO_USERS.viewer.email,
      VIEWER_PASSWORD: DEMO_USERS.viewer.password,
    };
    const transport = fetchTransport({ fetch: (request) => Promise.resolve(app.fetch(request)) });
    const session = createSession(resolveConfig(config, { env: given }), {}, { transport });

    const test = session.test();
    const shopper = await test.as("shopper");
    expect(shopper.platform).toBe("shop");
    expect((await test.as("viewer")).platform).toBe("admin");
    const me = await shopper.http().get("/auth/me", { expect: 200 });
    expect(me.body).toMatchObject({ email: DEMO_USERS.viewer.email });
    expect(await shopper.signsIn()).toBe(true);

    const shop = defineResource({
      platform: "shop",
      path: "/categories",
      list: true,
      retrieve: true,
      create: true,
    } as never);
    const run = (options: object) => {
      const off = { list: false, retrieve: false, create: false };
      return runPlan(crudSuite(shop as never, { ...off, ...options }), session);
    };
    expect(failures(await run({ personas: { shopper: { list: 200 } } }))).toEqual([]);
    const [wrong] = await run({ personas: { viewer: { list: 200 } } });
    expect(String(wrong?.error)).toContain(
      'crudSuite(categories).personas.viewer: "viewer" signs in to admin, and categories is on shop.',
    );
    const [owned] = await run({
      ownership: { owner: "shopper", other: "viewer", operations: ["retrieve"] },
    });
    expect(String(owned?.error)).toContain(
      'crudSuite(categories).ownership.other: "viewer" signs in to admin',
    );
    await session.close();

    expect(() => resolveConfig(config, { env: { ...given, VIEWER_EMAIL: undefined } })).toThrow(
      /access\.personas\.shopper\.credentials\.email/,
    );
    const lost = {
      ...config,
      access: { platform: "admin", personas: { a: { platform: "nope", auth: viewer } } },
    };
    expect(() => resolveConfig(lost as never, { env: given })).toThrow(
      /access\.personas\.a\.platform/,
    );
    expect(() =>
      defineAccess({ platform: "admin", personas: { a: { auth: viewer } as never } }),
    ).toThrow(/or \{ platform, auth \}/);
  });

  it("reports a persona's missing credentials at startup", () => {
    const config = defineConfig({
      ...baseConfig,
      access: defineAccess({
        platform: "admin",
        personas: {
          viewer: auth.login({ path: "/auth/login", credentials: { email: env("VIEWER_EMAIL") } }),
        },
      }),
    });
    expect(() => resolveConfig(config, { env: { ADMIN_EMAIL: "a", ADMIN_PASSWORD: "b" } })).toThrow(
      /access\.personas\.viewer\.credentials\.email/,
    );
    expect(() => defineAccess({ platform: "admin" })).toThrow(
      "defineAccess: give `permissions`, `provision` and `login`, or `personas`.",
    );
  });
});
