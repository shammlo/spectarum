import { describe, expect, it } from "vitest";
import { createApp, DEMO_USERS, type DemoApiOptions } from "../src/app.ts";

// The admin features beyond CRUD: trash, CSV import and export jobs, edit conflicts, customers,
// date ranges, the activity log, login lockout and the password reset through the outbox.

type Json = Record<string, unknown>;

function setup(options: DemoApiOptions = {}) {
  let clock = Date.parse("2026-12-15T12:00:00Z");
  const app = createApp({ now: () => clock, ...options });

  async function call(
    method: string,
    path: string,
    init: { token?: string; body?: unknown; headers?: Record<string, string>; raw?: BodyInit } = {},
  ) {
    const headers: Record<string, string> = { ...init.headers };
    if (init.token) headers.authorization = `Bearer ${init.token}`;
    let body: BodyInit | undefined = init.raw;
    if (init.body !== undefined) {
      headers["content-type"] = "application/json";
      body = JSON.stringify(init.body);
    }
    const res = await app.request(path, { method, headers, ...(body !== undefined && { body }) });
    const text = await res.text();
    let json: Json = {};
    try {
      json = text ? JSON.parse(text) : {};
    } catch {
      json = { text };
    }
    return { status: res.status, headers: res.headers, json, text };
  }

  async function login(user: keyof typeof DEMO_USERS = "admin") {
    const res = await call("POST", "/api/v1/auth/login", { body: DEMO_USERS[user] });
    return res.json.access_token as string;
  }

  return { app, call, login, tick: (ms: number) => (clock += ms) };
}

const csv = (text: string, name = "products.csv", type = "text/csv") => {
  const form = new FormData();
  form.set("file", new File([text], name, { type }));
  return form;
};

describe("products: the new fields", () => {
  it("keeps tags, channels, discount, reorder level, a date and a markdown description", async () => {
    const api = setup();
    const token = await api.login();
    const made = await api.call("POST", "/api/v1/products", {
      token,
      body: {
        name: "Lamp",
        sku: "LAMP-900",
        price: 10,
        category_id: 1,
        description: "**Bright** lamp",
        tags: ["sale", "new", "sale"],
        channels: ["store", "web"],
        discount_percent: 20,
        reorder_level: 3,
        available_from: "2027-01-31",
      },
    });
    expect(made.status).toBe(201);
    // Lists come back in the choices' order, each once.
    expect(made.json.data).toMatchObject({
      tags: ["new", "sale"],
      channels: ["web", "store"],
      discount_percent: 20,
      available_from: "2027-01-31",
    });

    const bad = await api.call("POST", "/api/v1/products", {
      token,
      body: {
        name: "Lamp",
        sku: "LAMP-901",
        price: 10,
        category_id: 1,
        tags: ["shiny"],
        discount_percent: 95,
        available_from: "2027-02-30",
      },
    });
    expect(bad.status).toBe(422);
    expect(Object.keys(bad.json).sort()).toEqual(["available_from", "discount_percent", "tags"]);
  });

  it("takes the product's discount off an order's unit price", async () => {
    const api = setup();
    const token = await api.login();
    // The seed's Standing Desk (5) is 15% off: 499 → 424.15.
    const order = await api.call("POST", "/api/v1/orders", {
      token,
      body: { items: [{ product_id: 5, quantity: 1 }] },
    });
    expect((order.json.data as { items: Json[] }).items[0]).toMatchObject({ unit_price: 424.15 });
  });
});

describe("products: the trash", () => {
  it("moves a deleted product to the trash, restores it, and deletes it for good", async () => {
    const api = setup();
    const token = await api.login();
    expect((await api.call("DELETE", "/api/v1/products/2", { token })).status).toBe(204);
    expect((await api.call("GET", "/api/v1/products/2", { token })).status).toBe(404);
    const trash = await api.call("GET", "/api/v1/products/trash", { token });
    expect((trash.json.data as Json[]).map((p) => p.id)).toEqual([2]);

    const restored = await api.call("POST", "/api/v1/products/2/restore", { token });
    expect(restored).toMatchObject({ status: 200, json: { data: { id: 2 } } });
    expect((await api.call("GET", "/api/v1/products/2", { token })).status).toBe(200);

    // In an order (seed order 3): to the trash, yes; gone for good, no.
    await api.call("DELETE", "/api/v1/products/2", { token });
    const purge = await api.call("DELETE", "/api/v1/products/trash/2", { token });
    expect(purge).toMatchObject({ status: 409, json: { code: "protected" } });
    // Pendant Light (3) is in no order.
    await api.call("DELETE", "/api/v1/products/3", { token });
    expect((await api.call("DELETE", "/api/v1/products/trash/3", { token })).status).toBe(204);
  });

  it("lets a category go when its products are only in the trash, and then refuses the restore", async () => {
    const api = setup();
    const token = await api.login();
    const category = await api.call("POST", "/api/v1/categories", {
      token,
      body: { name: "Short-lived" },
    });
    const categoryId = (category.json.data as Json).id;
    const product = await api.call("POST", "/api/v1/products", {
      token,
      body: { name: "Brief", sku: "BRIEF-001", price: 1, category_id: categoryId },
    });
    const productId = (product.json.data as Json).id;
    const blocked = await api.call("DELETE", `/api/v1/categories/${categoryId}`, { token });
    expect(blocked).toMatchObject({ status: 409, json: { code: "protected" } });

    await api.call("DELETE", `/api/v1/products/${productId}`, { token });
    expect((await api.call("DELETE", `/api/v1/categories/${categoryId}`, { token })).status).toBe(
      204,
    );
    const restore = await api.call("POST", `/api/v1/products/${productId}/restore`, { token });
    expect(restore).toMatchObject({ status: 409, json: { code: "conflict" } });
  });

  it("keeps a trashed product's SKU taken, and lets only who may delete restore", async () => {
    const api = setup();
    const token = await api.login();
    await api.call("DELETE", "/api/v1/products/3", { token });
    const again = await api.call("POST", "/api/v1/products", {
      token,
      body: { name: "Again", sku: "LAMP-003", price: 1, category_id: 1 },
    });
    expect(again).toMatchObject({ status: 422, json: { sku: [expect.any(String)] } });
    const viewer = await api.login("viewer");
    expect((await api.call("POST", "/api/v1/products/3/restore", { token: viewer })).status).toBe(
      403,
    );
  });
});

describe("products: CSV import and export", () => {
  it("imports every row or none, naming each bad row's field", async () => {
    const api = setup();
    const token = await api.login();
    const bad = await api.call("POST", "/api/v1/products/import", {
      token,
      raw: csv(
        'name,sku,price,stock,category\nGood One,GOOD-001,5,2,Lighting\n"Bad, price",BAD-001,cheap,,Lighting\nNo Category,NOCAT-001,5,,Garden\n',
      ),
    });
    expect(bad.status).toBe(422);
    expect(bad.json).toEqual({
      rows: [
        {},
        { price: ["A valid number is required."] },
        { category: ['No category named "Garden".'] },
      ],
    });
    // None were made.
    const sku = await api.call("GET", "/api/v1/products?search=GOOD-001", { token });
    expect((sku.json.meta as Json).total).toBe(0);

    const good = await api.call("POST", "/api/v1/products/import", {
      token,
      raw: csv('name,sku,price,category,tags\nGood One,GOOD-001,5,lighting,"new,eco"\n'),
    });
    expect(good).toMatchObject({ status: 201, json: { data: { created: 1 } } });
    const id = (good.json.data as { ids: number[] }).ids[0];
    const product = await api.call("GET", `/api/v1/products/${id}`, { token });
    expect(product.json.data).toMatchObject({ category_id: 1, tags: ["new", "eco"], stock: 0 });
  });

  it("rejects a file that is not CSV, or has no rows", async () => {
    const api = setup();
    const token = await api.login();
    const notCsv = await api.call("POST", "/api/v1/products/import", {
      token,
      raw: csv("hello", "notes.txt", "text/plain"),
    });
    expect(notCsv.json).toEqual({ file: ["Upload a CSV file."] });
    const empty = await api.call("POST", "/api/v1/products/import", {
      token,
      raw: csv("name,sku\n"),
    });
    expect(empty.status).toBe(422);
  });

  it("exports through a job: 202, pending, then a CSV to download", async () => {
    const api = setup();
    const token = await api.login();
    const viewer = await api.login("viewer");
    // A viewer may export: it only reads.
    const started = await api.call("POST", "/api/v1/products/export", { token: viewer });
    expect(started.status).toBe(202);
    const location = started.headers.get("location") as string;
    expect(started.json.data).toMatchObject({ status: "pending", download_url: null });

    const early = await api.call("GET", `${location}/download`, { token: viewer });
    expect(early).toMatchObject({ status: 409, json: { code: "not_ready" } });
    // Someone else's job does not exist for you.
    expect((await api.call("GET", location, { token })).status).toBe(404);

    api.tick(2000);
    const done = await api.call("GET", location, { token: viewer });
    expect(done.json.data).toMatchObject({ status: "done", download_url: `${location}/download` });
    const file = await api.call("GET", `${location}/download`, { token: viewer });
    expect(file.headers.get("content-type")).toContain("text/csv");
    expect(file.text.split("\n")[0]).toBe("id,name,sku,price,stock,status,category,tags");
    expect(file.text).toContain(
      '5,Standing Desk,DESK-001,499,4,published,Furniture,"sale,bestseller"',
    );
  });
});

describe("edit conflicts", () => {
  it("refuses an update whose If-Match is out of date with 412", async () => {
    const api = setup();
    const token = await api.login();
    const read = await api.call("GET", "/api/v1/products/1", { token });
    const etag = read.headers.get("etag") as string;
    expect(etag).toMatch(/^W\/"[0-9a-f]+"$/);

    const first = await api.call("PATCH", "/api/v1/products/1", {
      token,
      body: { stock: 9 },
      headers: { "if-match": etag },
    });
    expect(first.status).toBe(200);
    expect(first.headers.get("etag")).not.toBe(etag);

    const stale = await api.call("PATCH", "/api/v1/products/1", {
      token,
      body: { stock: 8 },
      headers: { "if-match": etag },
    });
    expect(stale).toMatchObject({ status: 412, json: { code: "precondition_failed" } });
    // Without If-Match, the last write wins, as before.
    const plain = await api.call("PATCH", "/api/v1/products/1", { token, body: { stock: 7 } });
    expect(plain.status).toBe(200);
  });
});

describe("categories in one request", () => {
  it("creates a category with its image as multipart, or saves nothing", async () => {
    const api = setup();
    const token = await api.login();
    const form = (image: File) => {
      const body = new FormData();
      body.set("name", "Garden");
      body.set("description", "");
      body.set("image", image);
      return body;
    };
    const pdf = new File(["%PDF"], "a.pdf", { type: "application/pdf" });
    const bad = await api.call("POST", "/api/v1/categories", { token, raw: form(pdf) });
    expect(bad).toMatchObject({ status: 422, json: { image: [expect.any(String)] } });
    const all = await api.call("GET", "/api/v1/categories/all", { token });
    expect((all.json as unknown as Json[]).some((c) => c.name === "Garden")).toBe(false);

    const png = new File([new Uint8Array([137, 80, 78, 71])], "g.png", { type: "image/png" });
    const made = await api.call("POST", "/api/v1/categories", { token, raw: form(png) });
    expect(made.status).toBe(201);
    // An empty text field is null where null is allowed.
    expect(made.json.data).toMatchObject({
      description: null,
      image_url: "/media/categories/4/g.png",
    });
  });
});

describe("customers and orders", () => {
  it("names a customer on an order, and filters orders by customer and day", async () => {
    const api = setup();
    const token = await api.login();
    const customers = await api.call("GET", "/api/v1/customers?search=omar", { token });
    expect((customers.json.data as Json[]).map((c) => c.name)).toEqual(["Omar Haddad"]);

    const missing = await api.call("POST", "/api/v1/orders", {
      token,
      body: { customer_id: 99, items: [{ product_id: 1, quantity: 1 }] },
    });
    expect(missing).toMatchObject({ status: 422, json: { customer_id: [expect.any(String)] } });
    const made = await api.call("POST", "/api/v1/orders", {
      token,
      body: { customer_id: 2, items: [{ product_id: 1, quantity: 1 }] },
    });
    expect(made.json.data).toMatchObject({ customer_id: 2 });

    const omar = await api.call("GET", "/api/v1/orders?customer_id=2", { token });
    expect((omar.json.data as Json[]).length).toBe(2);
    // The seed's orders are 0, 3, 9 and 20 days old; the clock is 2026-12-15.
    const week = await api.call("GET", "/api/v1/orders?created_after=2026-12-08", { token });
    expect((week.json.meta as Json).total).toBe(3);
    const before = await api.call("GET", "/api/v1/orders?created_before=2026-12-06", { token });
    expect((before.json.meta as Json).total).toBe(2);
    const wrong = await api.call("GET", "/api/v1/orders?created_after=yesterday", { token });
    expect(wrong).toMatchObject({ status: 422, json: { created_after: [expect.any(String)] } });
  });

  it("protects a customer who has orders", async () => {
    const api = setup();
    const token = await api.login();
    const res = await api.call("DELETE", "/api/v1/customers/1", { token });
    expect(res).toMatchObject({ status: 409, json: { code: "protected" } });
    expect((await api.call("DELETE", "/api/v1/customers/4", { token })).status).toBe(204);
  });
});

describe("the activity log", () => {
  it("records who changed what, newest first, for those with activity.view", async () => {
    const api = setup();
    const token = await api.login();
    await api.call("POST", "/api/v1/products/3/publish", { token });
    await api.call("PATCH", "/api/v1/products/1", { token, body: { stock: 1 } });
    await api.call("DELETE", "/api/v1/products/6", { token });
    // A failed change is not one.
    await api.call("POST", "/api/v1/products", { token, body: {} });

    const log = await api.call("GET", "/api/v1/activity", { token });
    expect((log.json.data as Json[]).map((a) => [a.action, a.resource, a.object_id])).toEqual([
      ["moved to trash", "products", 6],
      ["updated", "products", 1],
      ["publish", "products", 3],
    ]);
    expect((log.json.data as Json[])[1]).toMatchObject({
      actor_name: "Ada Admin",
      object_name: "Desk Lamp",
    });

    const viewer = await api.login("viewer");
    const seen = await api.call("GET", "/api/v1/activity?resource=products", { token: viewer });
    expect((seen.json.meta as Json).total).toBe(3);
  });
});

describe("sign-in lockout", () => {
  it("locks an email after five wrong passwords, for 30 seconds", async () => {
    const api = setup();
    const wrong = { email: DEMO_USERS.viewer.email, password: "nope" };
    for (let i = 0; i < 4; i++) {
      expect((await api.call("POST", "/api/v1/auth/login", { body: wrong })).status).toBe(401);
    }
    const locked = await api.call("POST", "/api/v1/auth/login", { body: wrong });
    expect(locked).toMatchObject({ status: 429, json: { code: "throttled" } });
    expect(locked.headers.get("retry-after")).toBe("30");
    // The right password waits too, but another email does not.
    const right = await api.call("POST", "/api/v1/auth/login", { body: DEMO_USERS.viewer });
    expect(right.status).toBe(429);
    expect(await api.login("admin")).toEqual(expect.any(String));

    api.tick(30_000);
    expect(await api.login("viewer")).toEqual(expect.any(String));
  });
});

describe("password reset", () => {
  it("emails a link to the outbox, and the link sets a new password once", async () => {
    const api = setup();
    const unknown = await api.call("POST", "/api/v1/auth/password-reset", {
      body: { email: "nobody@example.com" },
    });
    expect(unknown.status).toBe(202);
    const asked = await api.call("POST", "/api/v1/auth/password-reset", {
      body: { email: DEMO_USERS.viewer.email },
    });
    // The same answer either way.
    expect(asked.json).toEqual(unknown.json);

    const outbox = await api.call("GET", "/__outbox");
    const emails = outbox.json.data as Json[];
    expect(emails).toHaveLength(1);
    expect(emails[0]).toMatchObject({ to: DEMO_USERS.viewer.email });
    const token = new URL(emails[0]?.link as string, "http://x").searchParams.get("token");

    const short = await api.call("POST", "/api/v1/auth/password-reset/confirm", {
      body: { token, password: "short" },
    });
    expect(short).toMatchObject({ status: 422, json: { password: [expect.any(String)] } });
    const done = await api.call("POST", "/api/v1/auth/password-reset/confirm", {
      body: { token, password: "N3w-passw0rd!" },
    });
    expect(done.status).toBe(204);
    const again = await api.call("POST", "/api/v1/auth/password-reset/confirm", {
      body: { token, password: "N3w-passw0rd!" },
    });
    expect(again).toMatchObject({ status: 422, json: { token: [expect.any(String)] } });
    const login = await api.call("POST", "/api/v1/auth/login", {
      body: { email: DEMO_USERS.viewer.email, password: "N3w-passw0rd!" },
    });
    expect(login.status).toBe(200);
  });

  it("expires the link after an hour", async () => {
    const api = setup();
    await api.call("POST", "/api/v1/auth/password-reset", {
      body: { email: DEMO_USERS.admin.email },
    });
    const email = ((await api.call("GET", "/__outbox")).json.data as Json[])[0];
    const token = new URL(email?.link as string, "http://x").searchParams.get("token");
    api.tick(60 * 60 * 1000);
    const late = await api.call("POST", "/api/v1/auth/password-reset/confirm", {
      body: { token, password: "N3w-passw0rd!" },
    });
    expect(late).toMatchObject({ status: 422, json: { token: [expect.any(String)] } });
  });
});
