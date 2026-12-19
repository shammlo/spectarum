import { createApp } from "@spectarum-examples/demo-api";
import { DEMO_USERS } from "@spectarum-examples/demo-api/credentials";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  createSession,
  DependencyError,
  type DependencyMode,
  defineConfig,
  defineResource,
  fetchTransport,
  resolveConfig,
} from "../../src/index.js";
import { compactUnique, createRunContext } from "../../src/internal.js";
import { rejection } from "../http/rejection.js";
import { Category, CategoryCreate, config, Product, ProductCreate } from "../resources/fixtures.js";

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

const sample = ({ unique }: { unique: (label?: string) => string }) => ({
  name: unique("lamp"),
  sku: unique().toUpperCase(),
  price: 49.9,
});

const product = (dependsOn: Record<string, unknown>) =>
  defineResource({
    platform: "admin",
    path: "/products",
    list: true,
    retrieve: { response: Product },
    create: { body: ProductCreate },
    update: true,
    patch: true,
    delete: true,
    dependsOn: dependsOn as never,
    sample,
  });

function setup(options: { seed?: number; dependencies?: DependencyMode } = {}) {
  const app = createApp();
  const base = config.platforms.admin;
  const resolved = resolveConfig(
    defineConfig({
      platforms: {
        admin: { ...base, ...(options.dependencies && { dependencies: options.dependencies }) },
      },
    }),
    { env: { ADMIN_EMAIL: DEMO_USERS.admin.email, ADMIN_PASSWORD: DEMO_USERS.admin.password } },
  );
  const transport = fetchTransport({ fetch: (request) => Promise.resolve(app.fetch(request)) });
  const run = createRunContext({ runId: "pick1", workerIndex: 0, seed: options.seed ?? 7 });
  const session = createSession(resolved, { categories }, { transport, run });
  return { app, session, seeded: [...app.store.categories.keys()] };
}

describe("existing() dependencies", () => {
  it("picks a record the API already has, creates nothing, and records the pick", async () => {
    const { app, session, seeded } = setup();
    const test = session.test();
    const created = await test.create(product({ categoryId: categories.existing() }));

    expect(seeded).toContain(created.categoryId);
    expect(app.store.categories.size).toBe(seeded.length);
    expect(test.picks).toEqual([
      {
        field: "products.categoryId",
        resource: "categories",
        id: created.categoryId,
        position: expect.any(Number),
        of: seeded.length,
        seed: 7,
      },
    ]);
    expect(test.describeReplay()).toMatch(
      /^Replay with SPECTARUM_SEED=7:\n {2}- products\.categoryId: picked categories \d+ \(\d of 3\), seed 7$/,
    );
    const report = await test.close();
    expect(report.results.map((r) => r.label)).toEqual([`products ${created.id}`]);
  });

  it("makes the same picks for the same seed, and varies across seeds", async () => {
    const pick = async (seed: number) => {
      const { session } = setup({ seed });
      const test = session.test();
      const a = await test.create(product({ categoryId: categories.existing() }));
      const b = await test.create(product({ categoryId: categories.existing() }));
      await test.close();
      return [a.categoryId, b.categoryId];
    };
    expect(await pick(7)).toEqual(await pick(7));
    const picks = new Set<string>();
    for (let seed = 1; seed <= 12; seed++) picks.add(String(await pick(seed)));
    expect(picks.size).toBeGreaterThan(1);
  });

  it("narrows the choice with query parameters and a lenient where", async () => {
    const { app, session } = setup();
    const test = session.test();
    const lighting = [...app.store.categories.values()].find((c) => c.name === "Lighting");

    const byWhere = await test.create(
      product({ categoryId: categories.existing({ where: { name: "LIGHTING" } }) }),
    );
    const byQuery = await test.create(
      product({ categoryId: categories.existing({ query: { search: "light" } }) }),
    );
    expect(byWhere.categoryId).toBe(lighting?.id);
    expect(byQuery.categoryId).toBe(lighting?.id);
    await test.close();
  });

  it("never picks a record a test created, and says how to fix an empty pick", async () => {
    const { session } = setup();
    const test = session.test();
    const mine = await test.create(categories);
    const error = await rejection(
      test.create(product({ categoryId: categories.existing({ where: { name: mine.name } }) })),
      DependencyError,
    );
    expect(error.message).toBe(
      `products.categoryId: no existing categories where name = "${mine.name}" (GET http://store.test/api/v1/categories/list returned 4 record(s), none usable). Loosen \`where\`, seed one, or use \`categories.existing({ orCreate: true })\`.`,
    );
    await test.close();
  });

  it("never picks a test's record whose unique value was reshaped to fit its field", async () => {
    const { session } = setup();
    // As a pattern such as `^[A-Z0-9-]+$` makes the generator shape it: upper case, or compact.
    for (const shape of [
      (value: string) => value.toUpperCase(),
      (value: string) => value.replace(/[^A-Za-z0-9]/g, ""),
    ]) {
      const shaped = defineResource({
        ...categories,
        sample: ({ unique }) => ({ name: shape(unique("category")) }),
      });
      const test = session.test();
      const mine = await test.create(shaped);
      const error = await rejection(
        test.create(product({ categoryId: shaped.existing({ where: { name: mine.name } }) })),
        DependencyError,
      );
      expect(error.message).toMatch(/none usable/);
      await test.close();
    }
  });

  it("never picks a record another shard is making, even in its compact shape", async () => {
    const { app, session } = setup();
    const shard = createRunContext({ runId: "shard-2", workerIndex: 3 });
    const test = session.test();
    // As the other shard's generator shapes a value for a field of letters and digits only.
    const name = compactUnique(shard.unique("category"));
    expect(name).toMatch(/^[a-z0-9]+$/);
    const raw = await test.api
      .platform("admin")
      .post<{ id: number }>("/categories", { name }, { expect: 201 });
    const error = await rejection(
      test.create(product({ categoryId: categories.existing({ where: { name } }) })),
      DependencyError,
    );
    expect(error.message).toMatch(/none usable/);
    app.store.categories.delete(raw.body.id);
    await test.close();
  });

  it("will not pick from a resource whose test-made records look like the API's", async () => {
    const { session, seeded } = setup();
    const { sample: _sample, ...rest } = categories;
    // No sample and no unique field: a category a test makes cannot be told from a seeded one.
    const unmarked = defineResource(rest);
    const test = session.test();
    const error = await rejection(
      test.create(product({ categoryId: unmarked.existing() })),
      DependencyError,
    );
    expect(error.message).toMatch(
      /^products\.categoryId: will not pick an existing categories: a categories a test makes has no `unique\(\)` value/,
    );
    const allowed = await test.create(
      product({ categoryId: unmarked.existing({ allowUnmarked: true }) }),
    );
    expect(seeded).toContain(allowed.categoryId);
    // A field marked unique is filled with a run-unique value, so records can be told apart.
    const hinted = defineResource({
      ...rest,
      create: { body: CategoryCreate.extend({ name: z.string().meta({ unique: true }) }) },
    });
    const picked = await test.create(product({ categoryId: hinted.existing() }));
    expect(seeded).toContain(picked.categoryId);
    await test.close();
  });

  it("creates one when nothing matches and orCreate is set, and cleans it up", async () => {
    const { app, session, seeded } = setup();
    const test = session.test();
    const created = await test.create(
      product({
        categoryId: categories.existing({ where: { name: "Garden" }, orCreate: true }),
      }),
    );
    expect(seeded).not.toContain(created.categoryId);
    expect(test.picks).toEqual([]);
    await test.close();
    expect(app.store.categories.size).toBe(seeded.length);
  });

  it("follows the platform's dependency mode for plain dependencies", async () => {
    const existing = setup({ dependencies: "existing" });
    const test = existing.session.test();
    const picked = await test.create(product({ categoryId: categories }));
    expect(existing.seeded).toContain(picked.categoryId);
    await test.close();

    const orCreate = setup({ dependencies: "existing-or-create" });
    const other = orCreate.session.test();
    const kept = await other.create(product({ categoryId: categories }));
    expect(orCreate.seeded).toContain(kept.categoryId);
    await other.close();
  });

  it("rejects an unknown platform dependency mode", () => {
    expect(() =>
      resolveConfig(
        defineConfig({
          platforms: {
            admin: { baseUrl: "http://x.test", dependencies: "sometimes" as DependencyMode },
          },
        }),
      ),
    ).toThrow("platforms.admin.dependencies: must be one of: create, existing, existing-or-create");
  });

  it("explains when a resource cannot be listed", async () => {
    const { session } = setup();
    const writeOnly = defineResource({
      platform: "admin",
      path: "/categories",
      create: true,
      delete: true,
    });
    const error = await rejection(
      session.test().create(product({ categoryId: writeOnly.existing() })),
      DependencyError,
    );
    expect(error.message).toBe(
      'products.categoryId: cannot pick an existing categories because it has no "list" operation.',
    );
  });
});

describe("existing() on a paged list", () => {
  function pagedSetup() {
    const app = createApp();
    const at = new Date().toISOString();
    for (let n = 1; n <= 30; n++) {
      const id = app.store.nextId("categories");
      app.store.categories.set(id, {
        id,
        name: `Aisle ${n}`,
        description: null,
        image_url: null,
        created_at: at,
        updated_at: at,
      });
    }
    const resolved = resolveConfig(config, {
      env: { ADMIN_EMAIL: DEMO_USERS.admin.email, ADMIN_PASSWORD: DEMO_USERS.admin.password },
    });
    const sent: string[] = [];
    const transport = fetchTransport({
      fetch: (request) => {
        const url = new URL(request.url);
        if (/\/categories\/list$/.test(url.pathname)) sent.push(url.search);
        return Promise.resolve(app.fetch(request));
      },
    });
    const run = createRunContext({ runId: "pick2", workerIndex: 0, seed: 7 });
    const session = createSession(resolved, { categories }, { transport, run });
    return { session, sent };
  }
  const where = { name: "Aisle 30" };

  it("asks a list that states pagination for a large page", async () => {
    const { session, sent } = pagedSetup();
    const paged = defineResource({ ...categories, list: { pagination: true } });
    const picked = await session.test().existing(paged, { where });
    expect(picked.name).toBe("Aisle 30");
    expect(sent).toEqual(["?page=1&page_size=100"]);
  });

  it("reads further pages while none will do, and stops at the last", async () => {
    const { session, sent } = pagedSetup();
    // An API that does not know the page size parameter answers with its own 20 rows.
    const paged = defineResource({
      ...categories,
      list: { pagination: true, params: { pageSize: "per_page" } },
    });
    expect((await session.test().existing(paged, { where })).name).toBe("Aisle 30");
    expect(sent).toEqual(["?page=1&per_page=100", "?page=2&per_page=100"]);

    sent.length = 0;
    await expect(session.test().existing(paged, { where: { name: "Aisle 99" } })).rejects.toThrow(
      /no existing categories where name = "Aisle 99" \(GET .* and 1 more page\(s\) returned 33 record\(s\)/,
    );
    // Page 3 is past the end (404): no more pages, and no error of its own.
    expect(sent).toEqual(["?page=1&per_page=100", "?page=2&per_page=100", "?page=3&per_page=100"]);
  });

  it("reads one page of a list that does not say it pages", async () => {
    const { session, sent } = pagedSetup();
    await expect(session.test().existing(categories, { where })).rejects.toThrow(
      /no existing categories where name = "Aisle 30"/,
    );
    expect(sent).toEqual([""]);
  });
});
