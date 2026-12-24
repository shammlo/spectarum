import { describe, expect, it } from "vitest";
import {
  createSession,
  defineAction,
  defineConfig,
  defineResource,
  fetchTransport,
  resolveConfig,
} from "../../src/index.js";

/** A fake API that records each request and answers with an incrementing id. */
function fakeApi(status: (method: string, path: string) => number = () => 200) {
  const seen: string[] = [];
  let next = 1;
  const transport = fetchTransport({
    fetch: async (request) => {
      const { pathname } = new URL(request.url);
      seen.push(`${request.method} ${pathname}`);
      if (request.method === "GET" && /^\/api\/products(\/list)?$/.test(pathname)) {
        return Response.json([]);
      }
      const code = status(request.method, pathname);
      return code === 204
        ? new Response(null, { status: 204 })
        : Response.json({ id: next++ }, { status: code });
    },
  });
  const config = resolveConfig(
    defineConfig({ platforms: { admin: { baseUrl: "http://legacy.test", prefix: "/api" } } }),
  );
  return { seen, transport, config };
}

describe("endpoints", () => {
  it("ends every address in a slash when the resource's path does", async () => {
    const { seen, transport, config } = fakeApi();
    const orders = defineResource({
      platform: "admin",
      path: "/orders/",
      retrieve: true,
      create: true,
      update: true,
      delete: { endpoint: "DELETE /:id/remove" },
    });
    const ship = defineAction(orders, "ship", { endpoint: "POST /:id/ship/" });
    const session = createSession(config, { orders }, { transport });
    const test = session.test();
    await test.api.orders.create({});
    await test.api.orders.retrieve(1);
    await test.api.orders.update(1, {});
    await test.call(ship, { id: 1 });
    await test.close();
    expect(seen).toEqual([
      "POST /api/orders/",
      "GET /api/orders/1/",
      "PUT /api/orders/1/",
      "POST /api/orders/1/ship/",
      "DELETE /api/orders/1/remove",
    ]);
  });

  it("sends each operation to its overridden method and path", async () => {
    const { seen, transport, config } = fakeApi();
    const products = defineResource({
      platform: "admin",
      path: "/products",
      list: true,
      retrieve: true,
      create: { endpoint: "POST /create/" },
      update: { endpoint: "POST /:id/edit/" },
      patch: { endpoint: "POST /:id/edit/" },
      delete: { endpoint: "POST /:id/remove/" },
    });
    const session = createSession(config, { products }, { transport });
    const test = session.test();
    const { api } = test;

    const created = await api.products.create({ name: "Lamp" });
    await api.products.list();
    await api.products.retrieve(1);
    await api.products.update(1, { name: "Desk lamp" });
    await api.products.patch(1, { name: "Desk lamp" });
    expect(api.products.idOf(created)).toBe(1);
    await test.close();

    expect(seen).toEqual([
      "POST /api/products/create/",
      "GET /api/products/list",
      "GET /api/products/1",
      "POST /api/products/1/edit/",
      "POST /api/products/1/edit/",
      "POST /api/products/1/remove/",
    ]);
  });

  it("takes a record off the cleanup list when the overridden delete removes it", async () => {
    const { seen, transport, config } = fakeApi((method) => (method === "POST" ? 201 : 204));
    const things = defineResource({
      platform: "admin",
      path: "/things",
      list: true,
      retrieve: true,
      create: true,
      update: true,
      patch: true,
      delete: { endpoint: "DELETE /:id/" },
    });
    const test = createSession(config, { things }, { transport }).test();
    await test.api.things.create({});
    await test.api.things.delete(1);
    expect((await test.close()).results).toEqual([]);
    expect(seen).toEqual(["POST /api/things", "DELETE /api/things/1/"]);
  });

  it.each([
    [
      { create: { endpoint: "post /create" } },
      'create on /p: endpoint: expected "METHOD /path", e.g. "POST /:id/publish", got "post /create".',
    ],
    [
      { create: { endpoint: "POST create" } },
      'create on /p: endpoint: expected "METHOD /path", e.g. "POST /:id/publish", got "POST create".',
    ],
    [
      { update: { endpoint: "POST /edit/" } },
      'update on /p: the endpoint\'s path must contain :id, e.g. "POST /:id/".',
    ],
    [
      { list: { endpoint: "GET /:id/all" } },
      "list on /p: list acts on the collection, so its path cannot contain :id.",
    ],
    [{ create: "yes" }, "create on /p: give `true` or what is true of it"],
    [{ idfield: "uuid" }, "/p: unknown option `idfield`: did you mean `idField`?"],
    [
      { permission: "staff.view" },
      "/p: unknown option `permission`: it goes on each operation that has it, e.g. `create: { permission: … }`",
    ],
    [{ create: { bdy: {} } }, "create on /p: unknown option `bdy`: did you mean `body`?"],
    [{ delete: { response: {} } }, "delete on /p: unknown option `response`. Known: endpoint,"],
  ])("rejects %o with a clear message", (definition, message) => {
    expect(() =>
      defineResource({ platform: "admin", path: "/p", ...(definition as object) } as never),
    ).toThrow(message);
  });
});

describe("cleanup", () => {
  it("removes records with the resource's cleanup instead of DELETE, and judges its response", async () => {
    const { seen, transport, config } = fakeApi((method, path) =>
      path.endsWith("/archive") && path.includes("/2/") ? 409 : method === "POST" ? 201 : 200,
    );
    const products = defineResource({
      platform: "admin",
      path: "/products",
      list: true,
      retrieve: true,
      create: true,
      cleanup: ({ id, http }) => http.post(`/products/${id}/archive`),
    });
    const test = createSession(config, { products }, { transport }).test();
    await test.api.products.create({ name: "a" });
    await test.api.products.create({ name: "b" });

    const report = await test.close();
    expect(seen.slice(2)).toEqual([
      "POST /api/products/2/archive",
      "POST /api/products/1/archive",
      "POST /api/products/2/archive", // tried again once the other was gone
    ]);
    expect(report.results.map((r) => [r.label, r.outcome])).toEqual([
      ["products 2", "left-behind"],
      ["products 1", "deleted"],
    ]);
  });

  it("passes the created record to cleanup", async () => {
    const { transport, config } = fakeApi(() => 201);
    const received: unknown[] = [];
    const items = defineResource({
      platform: "admin",
      path: "/items",
      create: true,
      cleanup: async ({ id, record }) => {
        received.push({ id, record });
      },
    });
    const test = createSession(config, { items }, { transport }).test();
    await test.api.items.create({});
    await test.close();
    expect(received).toEqual([{ id: 1, record: { id: 1 } }]);
  });

  it("calls an action of the resource by name in cleanup, and names the ones it has", async () => {
    const { transport, config, seen } = fakeApi(() => 201);
    const orders = defineResource({
      platform: "admin",
      path: "/orders",
      create: true,
      cleanup: async ({ id, call }) => {
        await call("refund", { id });
        return call("remove", { id });
      },
    });
    defineAction(orders, "refund", { endpoint: "POST /:id/refund" });
    const test = createSession(config, { orders }, { transport }).test();
    await test.api.orders.create({});
    const report = await test.close();
    expect(seen.slice(1)).toEqual(["POST /api/orders/1/refund"]);
    expect(report.leftBehind.map((r) => r.reason)).toEqual([
      '/orders has no action named "remove" (it has: refund). An action is known once the file that defines it is imported: import it where the resource is used, e.g. in the spec or the setup file.',
    ]);
  });

  it("reports a record it cannot remove when there is no delete and no cleanup", async () => {
    const { transport, config } = fakeApi(() => 201);
    const logs = defineResource({ platform: "admin", path: "/logs", create: true });
    const test = createSession(config, { logs }, { transport }).test();
    await test.api.logs.create({});
    const report = await test.close();
    expect(report.leftBehind).toEqual([
      {
        label: "logs 1",
        outcome: "left-behind",
        reason: 'the resource has no "delete" operation and no `cleanup`, so it cannot be removed.',
      },
    ]);
  });
});

describe("list and table", () => {
  it("defaults the list to GET /list and the table to the collection", () => {
    const both = defineResource({
      platform: "admin",
      path: "/categories",
      list: true,
      table: true,
    });
    expect(both.operations.list).toMatchObject({ method: "GET", path: "/list" });
    expect(both.operations.table).toMatchObject({ method: "GET", path: "" });
  });

  it("refuses both at the same request, naming it and the fix", () => {
    expect(() =>
      defineResource({
        platform: "admin",
        path: "/categories",
        list: { endpoint: "GET /" },
        table: true,
      }),
    ).toThrow(
      "/categories: list and table are both GET /categories. They are two endpoints: give each its own (the list's default is `GET /list`), or keep only the one your API has.",
    );
    expect(() =>
      defineResource({
        platform: "admin",
        path: "/categories",
        list: { endpoint: "GET /" },
        table: { endpoint: "GET //" },
      }),
    ).toThrow("list and table are both GET /categories.");
  });

  it("takes either alone, at its default", () => {
    expect(
      defineResource({ platform: "admin", path: "/c", list: true }).operations.list?.path,
    ).toBe("/list");
    expect(
      defineResource({ platform: "admin", path: "/c", table: true }).operations.table?.path,
    ).toBe("");
  });
});
