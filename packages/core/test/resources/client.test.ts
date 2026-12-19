import { describe, expect, expectTypeOf, it } from "vitest";
import { z } from "zod";
import {
  createClient,
  defineAction,
  defineResource,
  fetchTransport,
  type HttpResponse,
  resolveConfig,
  SchemaValidationError,
  type Transport,
  type TransportRequest,
} from "../../src/index.js";
import { fillPath } from "../../src/internal.js";
import { rejection } from "../http/rejection.js";
import {
  archive,
  type Category,
  categories,
  demo,
  orders,
  type Product,
  products,
  publish,
} from "./fixtures.js";

describe("typed client against the demo API", () => {
  it("creates, reads, updates and deletes with typed bodies", async () => {
    const { config, transport } = demo();
    const api = createClient(config, { categories, products }, { transport });

    const category = await api.categories.create({ name: "Typed Lamps" }, { expect: 201 });
    expectTypeOf(category.body).toEqualTypeOf<z.infer<typeof Category>>();
    const categoryId = category.body.id;

    const created = await api.products.create(
      { name: "Arc lamp", sku: "ARC-001", price: 89.5, categoryId },
      { expect: 201 },
    );
    expect(created.body).toMatchObject({ name: "Arc lamp", status: "draft", categoryId });
    expect(api.products.idOf(created)).toBe(created.body.id);

    const published = await api.call(publish, { id: created.body.id }, { expect: 200 });
    expectTypeOf(published.body).toEqualTypeOf<z.infer<typeof Product>>();
    expect(published.body.status).toBe("published");

    const patched = await api.products.patch(created.body.id, { price: 79 }, { expect: 200 });
    expect(patched.body.price).toBe(79);

    const list = await api.products.list({ query: { search: "ARC-001" }, expect: 200 });
    expect(list.body.map((p) => p.sku)).toEqual(["ARC-001"]);
    expect(list.raw).toMatchObject({ meta: { total: 1 } });

    await api.call(archive, { id: created.body.id }, { expect: 200 });
    await api.products.delete(created.body.id, { expect: 204 });
    expect((await api.products.retrieve(created.body.id)).error?.category).toBe("not_found");
  });

  it("exposes only declared operations", () => {
    const { config, transport } = demo();
    const api = createClient(config, { orders }, { transport });
    expect("update" in api.orders).toBe(false);
    expect(typeof api.orders.delete).toBe("function");
    // @ts-expect-error orders do not support update
    void api.orders.update;
  });

  it("returns error responses instead of validating them", async () => {
    const { config, transport } = demo();
    const api = createClient(config, { products }, { transport });
    const res = await api.products.create({ name: "", sku: "bad sku", price: -1, categoryId: 1 });
    expect(res.status).toBe(422);
    expect(res.error?.fields.map((f) => f.kind)).toContain("blank");
  });

  it("throws SchemaValidationError when a response breaks the schema", async () => {
    const { config, transport } = demo();
    const strict = defineResource({
      platform: "admin",
      path: "/categories",
      list: true,
      retrieve: { response: z.object({ id: z.string(), slug: z.string() }) },
      create: true,
      update: true,
      patch: true,
      delete: true,
    });
    const api = createClient(config, { strict }, { transport });
    const error = await rejection<SchemaValidationError>(api.strict.list());
    expect(error).toBeInstanceOf(SchemaValidationError);
    expect(error.message).toMatch(
      /GET http:\/\/store\.test\/api\/v1\/categories\/list does not match its schema/,
    );
    expect(error.message).toMatch(/0\.id: /);

    expect(error.message).toMatch(
      /0\.slug: .*\n {4}\(has: id, name, description, imageUrl, createdAt, updatedAt\)/,
    );

    const lenient = createClient(config, { strict }, { transport, validate: false });
    expect((await lenient.strict.list()).ok).toBe(true);
  });

  it("names the keys a response has, and the field in another casing", async () => {
    const { config, transport } = demo();
    const snake = defineResource({
      platform: "admin",
      path: "/categories",
      list: true,
      retrieve: { response: z.object({ id: z.number(), image_url: z.string().nullable() }) },
      create: true,
      update: true,
      patch: true,
      delete: true,
    });
    const api = createClient(config, { snake }, { transport });
    const error = await rejection<SchemaValidationError>(api.snake.list());
    expect(error.message).toContain(
      '0.image_url: Invalid input: expected string, received undefined\n    (has: id, name, description, imageUrl, createdAt, updatedAt; did you mean "imageUrl"?)',
    );
  });

  it("shares one platform client (and one login) across resources", async () => {
    const { config, transport } = demo();
    const api = createClient(config, { categories, products }, { transport });
    expect(api.categories.http).toBe(api.products.http);
    expect(api.platform("admin")).toBe(api.categories.http);
    expect(() => api.platform("nope")).toThrow(/Unknown platform "nope" \(configured: admin\)/);
  });
});

describe("paths, scopes and ids", () => {
  const seen: TransportRequest[] = [];
  const transport: Transport = {
    async send(request) {
      seen.push(request);
      return {
        status: request.method === "GET" ? 200 : 201,
        headers: { "content-type": "application/json", "x-content-id": "77" },
        body: request.method === "GET" ? "[]" : JSON.stringify({ ok: true }),
      };
    },
  };
  const config = resolveConfig({
    platforms: { admin: { baseUrl: "https://api.test", prefix: "/v1" } },
  });
  const items = defineResource({
    platform: "admin",
    path: "/orders/:orderId/items",
    list: true,
    create: true,
  });
  const split = defineAction(items, "split", { endpoint: "POST /:itemId/split/:parts" });

  it("fills scoped and action path params, encoded", async () => {
    const api = createClient(config, { items }, { transport });
    const scoped = api.items.scope({ orderId: "a/b" });
    await scoped.list();
    await api.call(split, { orderId: "a/b", itemId: 3, parts: 2, body: { note: "x" } });
    expect(seen.map((r) => `${r.method} ${r.url}`)).toEqual([
      "GET https://api.test/v1/orders/a%2Fb/items/list",
      "POST https://api.test/v1/orders/a%2Fb/items/3/split/2",
    ]);
    expect(seen[1]?.body).toBe('{"note":"x"}');
    await expect(api.items.list()).rejects.toThrow(/Missing path parameter "orderId"/);
    // @ts-expect-error parts is missing
    await expect(api.call(split, { orderId: 1, itemId: 3 })).rejects.toThrow(
      "split: give `parts` to call POST /orders/:orderId/items/:itemId/split/:parts, e.g. `call(split, { parts: … })`.",
    );
  });

  it("finds ids in headers when the body has none", async () => {
    const api = createClient(config, { items }, { transport });
    const res = (await api.items.scope({ orderId: 1 }).create({})) as HttpResponse;
    expect(api.items.idOf(res)).toBe("77");
  });

  it("reads the id from a Location header's path, without its query or fragment", async () => {
    const api = createClient(config, { items });
    const at = (location: string) =>
      api.items.idOf({ body: {}, raw: {}, headers: { location } } as unknown as HttpResponse);
    expect(at("/v1/orders/1/items/42?view=full")).toBe("42");
    expect(at("https://api.test/v1/orders/1/items/42/#top")).toBe("42");
    expect(at("/v1/items/a%20b")).toBe("a b");
    expect(at("")).toBeUndefined();
  });

  it("finds rows at a dotted path, and under a key that holds a dot", async () => {
    const answer = (body: unknown): Transport => ({
      send: async () => ({
        status: 200,
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      }),
    });
    const paged = defineResource({
      platform: "admin",
      path: "/things",
      table: { items: "data.results" },
      list: { endpoint: "GET /all", items: "data.results" },
    });
    const nested = createClient(
      config,
      { paged },
      { transport: answer({ data: { results: [1] } }) },
    );
    expect((await nested.paged.table()).body).toEqual([1]);
    const dotted = createClient(config, { paged }, { transport: answer({ "data.results": [2] }) });
    expect((await dotted.paged.list()).body).toEqual([2]);
  });

  it("keeps a binary body byte for byte", async () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0xff, 0x00, 0xfe]);
    const files = defineResource({ platform: "admin", path: "/files", retrieve: true });
    const transport = fetchTransport({
      fetch: async () => new Response(png, { headers: { "content-type": "image/png" } }),
    });
    const api = createClient(config, { files }, { transport });
    const res = await api.files.retrieve(1);
    expect(res.bytes).toEqual(png);
    // A transport that gives only text still gives bytes: the text's.
    const text = createClient(config, { files }, { transport: answer('{"a":1}') });
    expect(new TextDecoder().decode((await text.files.retrieve(1)).bytes)).toBe('{"a":1}');

    function answer(body: string): Transport {
      return { send: async () => ({ status: 200, headers: {}, body }) };
    }
  });

  it("validates definitions", () => {
    expect(() => defineResource({ platform: "admin", path: "products" })).toThrow(
      /must start with "\/"/,
    );
    expect(() => defineResource({ platform: "admin", path: "/p", actions: {} } as never)).toThrow(
      "/p: unknown option `actions`. Known: platform, path, list, table,",
    );
    expect(() => defineAction(products, "publish now", { endpoint: "POST /:id/publish" })).toThrow(
      'defineAction: name it with a word, e.g. "changePassword", got "publish now".',
    );
    expect(() =>
      defineAction(products, "publish", { endpoint: "POST :id/publish" as never }),
    ).toThrow('publish on /products: endpoint: expected "METHOD /path"');
    expect(fillPath("/a/:id", { id: 5 })).toBe("/a/5");
  });
});
