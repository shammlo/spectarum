import { beforeEach, describe, expect, it } from "vitest";
import { createApp, DEMO_PARTNER_KEY, DEMO_USERS, type DemoApiOptions } from "../src/app.ts";

type Json = Record<string, unknown>;

function setup(options: DemoApiOptions = {}) {
  const app = createApp(options);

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
    return {
      status: res.status,
      headers: res.headers,
      json: (text ? JSON.parse(text) : null) as Json,
    };
  }

  async function login(user: keyof typeof DEMO_USERS = "admin") {
    const res = await call("POST", "/api/v1/auth/login", { body: DEMO_USERS[user] });
    return res.json.access_token as string;
  }

  return { app, call, login };
}

describe("auth", () => {
  it("issues bearer tokens and returns the current user", async () => {
    const { call } = setup();
    const login = await call("POST", "/api/v1/auth/login", { body: DEMO_USERS.admin });
    expect(login.status).toBe(200);
    expect(login.json).toMatchObject({ token_type: "Bearer", expires_in: 900 });

    const me = await call("GET", "/api/v1/auth/me", { token: login.json.access_token as string });
    expect(me.json.data).toMatchObject({ email: DEMO_USERS.admin.email, role: "admin" });
    expect(me.json.data).not.toHaveProperty("password");
  });

  it("rejects bad credentials and validates the login body", async () => {
    const { call } = setup();
    const bad = await call("POST", "/api/v1/auth/login", {
      body: { email: "admin@spectarum.store", password: "nope" },
    });
    expect(bad).toMatchObject({ status: 401, json: { code: "invalid_credentials" } });

    const empty = await call("POST", "/api/v1/auth/login", { body: {} });
    expect(empty.status).toBe(422);
    expect(empty.json).toEqual({
      email: ["This field is required."],
      password: ["This field is required."],
    });
  });

  it("distinguishes missing, invalid and expired tokens", async () => {
    let now = Date.UTC(2026, 0, 1);
    const { call, login } = setup({ tokenTtlSeconds: 60, now: () => now });

    expect((await call("GET", "/api/v1/categories")).json.code).toBe("not_authenticated");
    expect((await call("GET", "/api/v1/categories", { token: "forged" })).json.code).toBe(
      "token_invalid",
    );

    const token = await login();
    expect((await call("GET", "/api/v1/categories", { token })).status).toBe(200);
    now += 61_000;
    const expired = await call("GET", "/api/v1/categories", { token });
    expect(expired).toMatchObject({ status: 401, json: { code: "token_expired" } });
  });

  it("lets viewers read but not write", async () => {
    const { call, login } = setup();
    const token = await login("viewer");
    expect((await call("GET", "/api/v1/products", { token })).status).toBe(200);
    const write = await call("POST", "/api/v1/categories", { token, body: { name: "Nope" } });
    expect(write).toMatchObject({ status: 403, json: { code: "permission_denied" } });
  });
});

describe("order notes (nested)", () => {
  it("creates, reads, edits and deletes notes under one order only", async () => {
    const api = setup();
    const token = await api.login();
    const order = await api.call("POST", "/api/v1/orders", {
      token,
      body: { items: [{ product_id: 1, quantity: 1 }] },
    });
    const orderId = (order.json.data as Json).id;
    const base = `/api/v1/orders/${orderId}/notes`;

    const created = await api.call("POST", base, { token, body: { text: "Call first" } });
    expect(created).toMatchObject({ status: 201, json: { data: { order_id: orderId } } });
    const noteId = (created.json.data as Json).id;
    expect((await api.call("GET", base, { token })).json.data).toHaveLength(1);
    expect((await api.call("GET", `/api/v1/orders/1/notes/${noteId}`, { token })).status).toBe(404);
    const edited = await api.call("PATCH", `${base}/${noteId}`, { token, body: { text: "Done" } });
    expect(edited.json.data).toMatchObject({ text: "Done" });
    expect((await api.call("POST", base, { token, body: {} })).status).toBe(422);
    expect((await api.call("DELETE", `${base}/${noteId}`, { token })).status).toBe(204);
    expect((await api.call("GET", "/api/v1/orders/999/notes", { token })).status).toBe(404);
  });
});

describe("pricing profiles (nested, no create)", () => {
  it("gives every profile its own price for every product, changed one row at a time", async () => {
    const api = setup();
    const token = await api.login();
    const profiles = (await api.call("GET", "/api/v1/pricing-profiles", { token })).json;
    expect(profiles).toHaveLength(2);
    const made = await api.call("POST", "/api/v1/pricing-profiles", {
      token,
      body: { name: "Staff" },
    });
    expect(made.status).toBe(201);
    const profileId = (made.json.data as Json).id;
    const base = `/api/v1/pricing-profiles/${profileId}/details`;

    const rows = (await api.call("GET", base, { token })).json as unknown as Json[];
    expect(rows).toHaveLength(6);
    const row = rows[0] as Json;
    expect(row).toMatchObject({ profile_id: profileId, product_name: "Desk Lamp" });
    const changed = await api.call("PUT", `${base}/${row.id}`, { token, body: { price: 1 } });
    expect(changed.json.data).toMatchObject({ price: 1 });
    // Another profile's row of the same product is untouched, and not found under this one.
    const retail = (await api.call("GET", "/api/v1/pricing-profiles/1/details", { token }))
      .json as unknown as Json[];
    expect(retail[0]).toMatchObject({ product_id: row.product_id, price: 39.9 });
    expect((await api.call("GET", `${base}/${retail[0]?.id}`, { token })).status).toBe(404);
    expect((await api.call("PUT", `${base}/${row.id}`, { token, body: {} })).status).toBe(422);

    expect(
      (await api.call("DELETE", `/api/v1/pricing-profiles/${profileId}`, { token })).status,
    ).toBe(204);
    expect((await api.call("GET", base, { token })).status).toBe(404);
    const viewer = await api.login("viewer");
    expect(
      (await api.call("GET", base.replace(String(profileId), "1"), { token: viewer })).status,
    ).toBe(200);
    expect(
      (
        await api.call("PUT", `/api/v1/pricing-profiles/1/details/${retail[0]?.id}`, {
          token: viewer,
          body: { price: 2 },
        })
      ).status,
    ).toBe(403);
  });
});

describe("saved views", () => {
  it("are private to their owner, even from an admin", async () => {
    const { call, login } = setup();
    const viewer = await login("viewer");
    const admin = await login("admin");
    const body = { name: "Drafts", section: "products", query: "status=draft" };
    const made = await call("POST", "/api/v1/saved-views", { token: viewer, body });
    expect(made.status).toBe(201);
    expect(made.json.data).toMatchObject({ ...body, pinned: false });
    expect(made.json.data).not.toHaveProperty("owner_id");
    const path = `/api/v1/saved-views/${(made.json.data as Json).id}`;

    for (const [method, to] of [
      ["GET", path],
      ["PUT", path],
      ["PATCH", path],
      ["DELETE", path],
      ["POST", `${path}/pin`],
    ] as const) {
      const sent = method === "GET" ? {} : { body };
      expect((await call(method, to, { token: admin, ...sent })).status).toBe(404);
    }
    const listed = async (token: string) =>
      (await call("GET", "/api/v1/saved-views", { token })).json.data;
    expect(await listed(admin)).toEqual([]);
    expect(await listed(viewer)).toEqual([made.json.data]);
    expect((await call("GET", "/api/v1/activity", { token: admin })).json.data).toEqual([]);

    // The same name is taken for its owner, and free for anyone else.
    expect((await call("POST", "/api/v1/saved-views", { token: viewer, body })).status).toBe(422);
    expect((await call("POST", "/api/v1/saved-views", { token: admin, body })).status).toBe(201);
    expect((await call("POST", `${path}/pin`, { token: viewer })).json.data).toMatchObject({
      pinned: true,
    });
    expect((await call("DELETE", path, { token: viewer })).status).toBe(204);
  });
});

describe("roles, users and permissions", () => {
  async function userWith(api: ReturnType<typeof setup>, admin: string, granted: string[]) {
    const role = await api.call("POST", "/api/v1/roles", {
      token: admin,
      body: { name: `role-${granted.join("+") || "none"}`, permissions: granted },
    });
    expect(role.status).toBe(201);
    const email = `u${(role.json.data as Json).id}@example.test`;
    const user = await api.call("POST", "/api/v1/users", {
      token: admin,
      body: { email, password: "Pa55word!", role_id: (role.json.data as Json).id },
    });
    expect(user.status).toBe(201);
    expect(user.json.data).not.toHaveProperty("password");
    const login = await api.call("POST", "/api/v1/auth/login", {
      body: { email, password: "Pa55word!" },
    });
    return login.json.access_token as string;
  }

  it("lists every permission code", async () => {
    const api = setup();
    const res = await api.call("GET", "/api/v1/permissions", { token: await api.login("viewer") });
    expect(res.json.data).toContainEqual({ codename: "products.add" });
  });

  it("checks each method against its own permission, plus any extra one", async () => {
    const api = setup();
    const admin = await api.login();
    const body = { name: "Lamp", sku: "LAMP-900", price: 1, category_id: 1 };

    const addOnly = await userWith(api, admin, ["products.add"]);
    expect((await api.call("POST", "/api/v1/products", { token: addOnly, body })).status).toBe(403);
    expect((await api.call("GET", "/api/v1/products", { token: addOnly })).status).toBe(403);

    const enough = await userWith(api, admin, ["products.add", "categories.view"]);
    const created = await api.call("POST", "/api/v1/products", { token: enough, body });
    expect(created.status).toBe(201);
    const id = (created.json.data as Json).id;
    expect((await api.call("DELETE", `/api/v1/products/${id}`, { token: enough })).status).toBe(
      403,
    );
    expect(
      (await api.call("POST", `/api/v1/products/${id}/publish`, { token: enough })).status,
    ).toBe(403);

    const changer = await userWith(api, admin, ["products.change"]);
    expect(
      (await api.call("POST", `/api/v1/products/${id}/publish`, { token: changer })).status,
    ).toBe(200);
  });

  it("validates roles and users", async () => {
    const api = setup();
    const token = await api.login();
    const role = await api.call("POST", "/api/v1/roles", {
      token,
      body: { name: "Admin", permissions: ["nope.view"] },
    });
    expect(role).toMatchObject({
      status: 422,
      json: { name: ["role with this name already exists."] },
    });
    expect(JSON.stringify(role.json.permissions)).toContain(
      '\\"nope.view\\" is not a valid choice.',
    );
    const user = await api.call("POST", "/api/v1/users", {
      token,
      body: { email: DEMO_USERS.viewer.email, password: "short", role_id: 99 },
    });
    expect(user.status).toBe(422);
    expect(Object.keys(user.json).sort()).toEqual(["email", "password", "role_id"]);
  });

  it("protects roles in use and lets deleted users' tokens die", async () => {
    const api = setup();
    const admin = await api.login();
    expect((await api.call("DELETE", "/api/v1/roles/1", { token: admin })).status).toBe(409);
    const viewer = await api.login("viewer");
    expect((await api.call("DELETE", "/api/v1/users/2", { token: admin })).status).toBe(204);
    expect((await api.call("GET", "/api/v1/products", { token: viewer })).status).toBe(401);
  });
});

describe("categories", () => {
  let api: ReturnType<typeof setup>;
  let token: string;
  beforeEach(async () => {
    api = setup();
    token = await api.login();
  });

  it("supports the full CRUD lifecycle", async () => {
    const created = await api.call("POST", "/api/v1/categories", {
      token,
      body: { name: "  Garden " },
    });
    expect(created.status).toBe(201);
    const id = (created.json.data as Json).id;
    expect(created.headers.get("x-content-id")).toBe(String(id));
    expect(created.json.data).toMatchObject({ name: "Garden", description: null, image_url: null });

    const patched = await api.call("PATCH", `/api/v1/categories/${id}`, {
      token,
      body: { description: "Outdoor" },
    });
    expect(patched.json.data).toMatchObject({ name: "Garden", description: "Outdoor" });

    const replaced = await api.call("PUT", `/api/v1/categories/${id}`, {
      token,
      body: { name: "Patio" },
    });
    expect(replaced.json.data).toMatchObject({ name: "Patio", description: null });

    expect((await api.call("GET", `/api/v1/categories/${id}`, { token })).status).toBe(200);
    expect((await api.call("DELETE", `/api/v1/categories/${id}`, { token })).status).toBe(204);
    const gone = await api.call("DELETE", `/api/v1/categories/${id}`, { token });
    expect(gone).toMatchObject({ status: 404, json: { detail: "Not found." } });
  });

  it("reports every invalid field, unique conflicts and malformed JSON", async () => {
    const invalid = await api.call("POST", "/api/v1/categories", {
      token,
      body: { name: "x".repeat(101), description: 42 },
    });
    expect(invalid.status).toBe(422);
    expect(invalid.json).toEqual({
      name: ["Ensure this field has no more than 100 characters."],
      description: ["Not a valid string."],
    });

    const duplicate = await api.call("POST", "/api/v1/categories", {
      token,
      body: { name: "lighting" },
    });
    expect(duplicate.json).toEqual({ name: ["category with this name already exists."] });

    const malformed = await api.call("POST", "/api/v1/categories", {
      token,
      raw: "{name:",
      headers: { "content-type": "application/json" },
    });
    expect(malformed).toMatchObject({ status: 400, json: { code: "parse_error" } });
  });

  it("protects categories that still have products", async () => {
    const res = await api.call("DELETE", "/api/v1/categories/1", { token });
    expect(res).toMatchObject({ status: 409, json: { code: "protected" } });
  });

  it("serves a plain-array listing and list metadata", async () => {
    const all = await api.call("GET", "/api/v1/categories/all", { token });
    expect(Array.isArray(all.json)).toBe(true);
    expect(all.json).toHaveLength(3);

    const meta = await api.call("GET", "/api/v1/categories/meta", { token });
    expect(meta.json.data).toMatchObject({
      search: ["name", "description"],
      ordering: ["id", "name", "created_at"],
    });
  });

  it("accepts multipart image uploads and validates them", async () => {
    const form = new FormData();
    form.set(
      "image",
      new File([new Uint8Array([137, 80, 78, 71])], "logo.png", { type: "image/png" }),
    );
    const ok = await api.call("POST", "/api/v1/categories/1/image", { token, raw: form });
    expect(ok.json.data).toMatchObject({ image_url: "/media/categories/1/logo.png" });

    const wrongType = new FormData();
    wrongType.set("image", new File(["hello"], "notes.txt", { type: "text/plain" }));
    const rejected = await api.call("POST", "/api/v1/categories/1/image", {
      token,
      raw: wrongType,
    });
    expect(rejected.status).toBe(422);

    const missing = await api.call("POST", "/api/v1/categories/1/image", {
      token,
      raw: new FormData(),
    });
    expect(missing.json).toEqual({ image: ["No file was submitted."] });
  });

  it("serves an uploaded image under /media", async () => {
    const bytes = new Uint8Array([137, 80, 78, 71, 1, 2, 3]);
    const form = new FormData();
    form.set("image", new File([bytes], "logo.png", { type: "image/png" }));
    await api.call("POST", "/api/v1/categories/1/image", { token, raw: form });

    const served = await api.app.request("/media/categories/1/logo.png");
    expect(served.status).toBe(200);
    expect(served.headers.get("content-type")).toBe("image/png");
    expect(new Uint8Array(await served.arrayBuffer())).toEqual(bytes);
    expect((await api.app.request("/media/categories/1/other.png")).status).toBe(404);
  });
});

describe("the signed-in user's own profile", () => {
  const png = () => {
    const form = new FormData();
    form.set(
      "avatar",
      new File([new Uint8Array([137, 80, 78, 71])], "me.png", { type: "image/png" }),
    );
    return form;
  };

  it("lets anyone, the viewer too, change their name and email", async () => {
    const api = setup();
    const token = await api.login("viewer");
    const changed = await api.call("PATCH", "/api/v1/auth/me", {
      token,
      body: { name: "Vic", email: "vic@example.test" },
    });
    expect(changed.status).toBe(200);
    expect(changed.json.data).toMatchObject({ name: "Vic", email: "vic@example.test" });
    expect(changed.json.data).not.toHaveProperty("password");

    const taken = await api.call("PATCH", "/api/v1/auth/me", {
      token,
      body: { email: DEMO_USERS.admin.email },
    });
    expect(taken).toMatchObject({ status: 422, json: { email: [expect.any(String)] } });
  });

  it("changes the password only with the current one, keeping this session", async () => {
    const api = setup();
    const token = await api.login("viewer");
    const other = await api.login("viewer");
    const wrong = await api.call("POST", "/api/v1/auth/me/password", {
      token,
      body: { current_password: "nope", password: "N3w-passw0rd!" },
    });
    expect(wrong).toMatchObject({ status: 422, json: { current_password: [expect.any(String)] } });

    const done = await api.call("POST", "/api/v1/auth/me/password", {
      token,
      body: { current_password: DEMO_USERS.viewer.password, password: "N3w-passw0rd!" },
    });
    expect(done.status).toBe(204);
    expect((await api.call("GET", "/api/v1/auth/me", { token })).status).toBe(200);
    expect((await api.call("GET", "/api/v1/auth/me", { token: other })).status).toBe(401);
  });

  it("uploads an avatar for oneself, and for staff with staff.change", async () => {
    const api = setup();
    const viewer = await api.login("viewer");
    const own = await api.call("POST", "/api/v1/auth/me/avatar", { token: viewer, raw: png() });
    expect(own.json.data).toMatchObject({ avatar_url: "/media/avatars/2/me.png" });
    expect((await api.app.request("/media/avatars/2/me.png")).status).toBe(200);

    const denied = await api.call("POST", "/api/v1/staff/1/avatar", { token: viewer, raw: png() });
    expect(denied.status).toBe(403);
    const admin = await api.login("admin");
    const staff = await api.call("POST", "/api/v1/staff/2/avatar", { token: admin, raw: png() });
    expect(staff.json.data).toMatchObject({ avatar_url: "/media/avatars/2/me.png" });
  });

  it("creates a staff member and their picture in one multipart request", async () => {
    const api = setup();
    const token = await api.login("admin");
    const member = (avatar: File) => {
      const form = new FormData();
      form.set("name", "Nadia");
      form.set("email", "nadia@example.test");
      form.set("password", "N3w-passw0rd!");
      form.set("role_id", "1");
      form.set("avatar", avatar);
      return form;
    };

    // A bad picture is a field error, and nothing is saved.
    const text = new File(["hello"], "note.txt", { type: "text/plain" });
    const bad = await api.call("POST", "/api/v1/staff", { token, raw: member(text) });
    expect(bad).toMatchObject({ status: 422, json: { avatar: [expect.any(String)] } });
    const all = await api.call("GET", "/api/v1/staff/all", { token });
    expect(all.json).not.toContainEqual(expect.objectContaining({ email: "nadia@example.test" }));

    const picture = new File([new Uint8Array([137, 80, 78, 71])], "nadia.png", {
      type: "image/png",
    });
    const made = await api.call("POST", "/api/v1/staff", { token, raw: member(picture) });
    expect(made.status).toBe(201);
    const id = made.headers.get("x-content-id");
    expect(made.json.data).toMatchObject({
      role_id: 1,
      avatar_url: `/media/avatars/${id}/nadia.png`,
    });
    expect((await api.app.request(`/media/avatars/${id}/nadia.png`)).status).toBe(200);
  });
});

describe("products", () => {
  let api: ReturnType<typeof setup>;
  let token: string;
  beforeEach(async () => {
    api = setup();
    token = await api.login();
  });

  it("paginates, searches, filters and orders", async () => {
    const page = await api.call("GET", "/api/v1/products?page_size=2&page=2", { token });
    expect(page.json.meta).toEqual({ page: 2, page_size: 2, total: 6, total_pages: 3 });

    const search = await api.call("GET", "/api/v1/products?search=lamp", { token });
    expect((search.json.data as Json[]).map((p) => p.sku)).toEqual([
      "LAMP-001",
      "LAMP-002",
      "LAMP-003",
    ]);

    const filtered = await api.call(
      "GET",
      "/api/v1/products?status=published&category_id=1&ordering=-price",
      { token },
    );
    expect((filtered.json.data as Json[]).map((p) => p.price)).toEqual([89, 39.9]);
  });

  it("rejects unsupported ordering, invalid filters and out-of-range pages", async () => {
    const bad = await api.call(
      "GET",
      "/api/v1/products?ordering=secret&status=lost&category_id=x",
      { token },
    );
    expect(bad.status).toBe(422);
    expect(Object.keys(bad.json).sort()).toEqual(["category_id", "ordering", "status"]);

    const page = await api.call("GET", "/api/v1/products?page=99", { token });
    expect(page).toMatchObject({ status: 404, json: { code: "invalid_page" } });
  });

  it("validates types, patterns, choices and foreign keys", async () => {
    const res = await api.call("POST", "/api/v1/products", {
      token,
      body: { name: "", sku: "bad sku", price: -1, stock: 1.5, status: "sold", category_id: 999 },
    });
    expect(res.status).toBe(422);
    expect(res.json).toEqual({
      name: ["This field may not be blank."],
      sku: ["SKU must be 3-32 characters: uppercase letters, digits and hyphens."],
      price: ["Ensure this value is greater than or equal to 0."],
      stock: ["A valid integer is required."],
      status: ['"sold" is not a valid choice.'],
      category_id: ['Invalid pk "999" - object does not exist.'],
    });
  });

  it("applies defaults and enforces state transitions", async () => {
    const created = await api.call("POST", "/api/v1/products", {
      token,
      body: { name: "Wall Lamp", sku: "LAMP-010", price: "45.5", category_id: 1 },
    });
    const product = created.json.data as Json;
    expect(product).toMatchObject({ price: 45.5, stock: 0, status: "draft" });

    const published = await api.call("POST", `/api/v1/products/${product.id}/publish`, { token });
    expect(published.json.data).toMatchObject({ status: "published" });
    const again = await api.call("POST", `/api/v1/products/${product.id}/publish`, { token });
    expect(again).toMatchObject({ status: 409, json: { code: "invalid_state" } });
  });
});

describe("orders", () => {
  let api: ReturnType<typeof setup>;
  let token: string;
  beforeEach(async () => {
    api = setup();
    token = await api.login();
  });

  it("computes totals and moves through pay with stock checks", async () => {
    const created = await api.call("POST", "/api/v1/orders", {
      token,
      body: {
        items: [
          { product_id: 1, quantity: 3 },
          { product_id: 4, quantity: 1 },
        ],
      },
    });
    expect(created.status).toBe(201);
    const order = created.json.data as Json;
    expect(order).toMatchObject({ status: "pending", total: 268.7 });

    const paid = await api.call("POST", `/api/v1/orders/${order.id}/pay`, { token });
    expect(paid.json.data).toMatchObject({ status: "paid" });
    const product = await api.call("GET", "/api/v1/products/1", { token });
    expect((product.json.data as Json).stock).toBe(22);

    const del = await api.call("DELETE", `/api/v1/orders/${order.id}`, { token });
    expect(del).toMatchObject({ status: 409, json: { code: "protected" } });

    const refunded = await api.call("POST", `/api/v1/orders/${order.id}/refund`, { token });
    expect(refunded.json.data).toMatchObject({ status: "refunded" });
    const restocked = await api.call("GET", "/api/v1/products/1", { token });
    expect((restocked.json.data as Json).stock).toBe(25);
    expect((await api.call("DELETE", `/api/v1/orders/${order.id}`, { token })).status).toBe(204);
  });

  it("refuses to pay when stock is insufficient", async () => {
    const created = await api.call("POST", "/api/v1/orders", {
      token,
      body: { items: [{ product_id: 5, quantity: 5 }] },
    });
    const pay = await api.call("POST", `/api/v1/orders/${(created.json.data as Json).id}/pay`, {
      token,
    });
    expect(pay).toMatchObject({ status: 409, json: { code: "insufficient_stock" } });
  });

  it("returns nested per-item errors", async () => {
    const res = await api.call("POST", "/api/v1/orders", {
      token,
      body: {
        items: [{ product_id: 1, quantity: 1 }, { quantity: 0 }, { product_id: 3, quantity: 1 }],
      },
    });
    expect(res.status).toBe(422);
    expect(res.json).toEqual({
      items: [
        {},
        {
          product_id: ["This field is required."],
          quantity: ["Ensure this value is greater than or equal to 1."],
        },
        { product_id: ["Product 3 is draft and cannot be ordered."] },
      ],
    });
  });

  it("validates the items list itself", async () => {
    expect((await api.call("POST", "/api/v1/orders", { token, body: {} })).json).toEqual({
      items: ["This field is required."],
    });
    expect((await api.call("POST", "/api/v1/orders", { token, body: { items: [] } })).json).toEqual(
      { items: ["This list may not be empty."] },
    );
  });
});

describe("partner API", () => {
  it("requires an API key and exposes only published products", async () => {
    const { call } = setup();
    expect((await call("GET", "/api/partner/v1/products")).json.code).toBe("invalid_api_key");
    const res = await call("GET", "/api/partner/v1/products", {
      headers: { "x-api-key": DEMO_PARTNER_KEY },
    });
    expect((res.json.data as Json[]).map((p) => p.sku)).toEqual([
      "LAMP-001",
      "LAMP-002",
      "CHAIR-001",
      "DESK-001",
    ]);
  });
});

describe("problem+json format", () => {
  it("renders RFC 9457 problems with JSON pointers", async () => {
    const { app, login } = setup({ errorFormat: "problem" });
    const token = await login();
    const res = await app.request("/api/v1/orders", {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ items: [{ product_id: 1, quantity: 0 }] }),
    });
    expect(res.status).toBe(422);
    expect(res.headers.get("content-type")).toBe("application/problem+json");
    expect(await res.json()).toEqual({
      type: "https://spectarum.shamlo.dev/demo-api/errors/invalid",
      title: "Invalid input.",
      status: 422,
      errors: [
        {
          pointer: "/items/0/quantity",
          code: "min_value",
          detail: "Ensure this value is greater than or equal to 1.",
        },
      ],
    });
  });
});

describe("system", () => {
  it("resets to seed data", async () => {
    const { call, login } = setup();
    const token = await login();
    await call("POST", "/api/v1/categories", { token, body: { name: "Temporary" } });
    expect((await call("POST", "/__reset")).status).toBe(204);
    const fresh = await login();
    const all = await call("GET", "/api/v1/categories/all", { token: fresh });
    expect(all.json).toHaveLength(3);
    expect((await call("GET", "/api/v1/auth/me", { token })).status).toBe(401);
  });

  it("can disable reset and reports health", async () => {
    const { call } = setup({ allowReset: false });
    expect((await call("POST", "/__reset")).status).toBe(404);
    expect((await call("GET", "/health")).json).toEqual({ status: "ok" });
  });
});

describe("staff", () => {
  const member = {
    name: "Sam Staff",
    email: "sam@example.test",
    password: "Pa55word!",
    role_id: 2,
  };

  it("serves rows to the table, more to the detail page, and a plain list", async () => {
    const api = setup();
    const token = await api.login();
    const created = await api.call("POST", "/api/v1/staff", { token, body: member });
    expect(created.status).toBe(201);
    const id = (created.json.data as Json).id;
    expect(created.json.data).not.toHaveProperty("password");

    const table = await api.call("GET", "/api/v1/staff?search=sam&status=active", { token });
    expect(table.json.data).toEqual([
      expect.objectContaining({ id, name: "Sam Staff", status: "active", role_id: 2 }),
    ]);
    expect((table.json.data as Json[])[0]).not.toHaveProperty("role");
    const page = await api.call("GET", `/api/v1/staff/${id}`, { token });
    expect(page.json.data).toMatchObject({ id, role: { id: 2, name: "Viewer" } });
    const all = await api.call("GET", "/api/v1/staff/all", { token });
    expect(all.json).toContainEqual({ id, name: "Sam Staff", email: "sam@example.test" });

    const edited = await api.call("PUT", `/api/v1/staff/${id}`, {
      token,
      body: { name: "Sam S.", email: "sam@example.test", role_id: 1 },
    });
    expect(edited.json.data).toMatchObject({ name: "Sam S.", role: { name: "Admin" } });
    const taken = await api.call("POST", "/api/v1/staff", { token, body: member });
    expect(taken).toMatchObject({ status: 422, json: { email: [expect.any(String)] } });
  });

  it("changes a password, a role and a status, each behind its own permission", async () => {
    const api = setup();
    const admin = await api.login();
    const id = (
      (await api.call("POST", "/api/v1/staff", { token: admin, body: member })).json.data as Json
    ).id;
    const signIn = (password: string) =>
      api.call("POST", "/api/v1/auth/login", { body: { email: member.email, password } });
    const session = (await signIn(member.password)).json.access_token as string;

    const changed = await api.call("POST", `/api/v1/staff/${id}/change-password`, {
      token: admin,
      body: { password: "N3w-passw0rd!" },
    });
    expect(changed.status).toBe(200);
    expect((await signIn(member.password)).status).toBe(401);
    expect((await signIn("N3w-passw0rd!")).status).toBe(200);
    expect((await api.call("GET", "/api/v1/auth/me", { token: session })).status).toBe(401);

    const short = await api.call("POST", `/api/v1/staff/${id}/change-password`, {
      token: admin,
      body: { password: "short" },
    });
    expect(short).toMatchObject({ status: 422, json: { password: [expect.any(String)] } });

    const assigned = await api.call("POST", `/api/v1/staff/${id}/assign-role`, {
      token: admin,
      body: { role_id: 1 },
    });
    expect(assigned.json.data).toMatchObject({ role_id: 1, role: { name: "Admin" } });
    const unknown = await api.call("POST", `/api/v1/staff/${id}/assign-role`, {
      token: admin,
      body: { role_id: 999 },
    });
    expect(unknown.status).toBe(422);

    const suspend = () =>
      api.call("POST", `/api/v1/staff/${id}/change-status`, {
        token: admin,
        body: { status: "suspended" },
      });
    expect((await suspend()).status).toBe(200);
    expect((await signIn("N3w-passw0rd!")).status).toBe(403);
    expect((await suspend()).status).toBe(409);

    // Each action needs its own permission, not staff.change.
    const role = await api.call("POST", "/api/v1/roles", {
      token: admin,
      body: { name: "changer", permissions: ["staff.change", "roles.view"] },
    });
    await api.call("POST", "/api/v1/users", {
      token: admin,
      body: {
        email: "c@example.test",
        password: "Pa55word!",
        role_id: (role.json.data as Json).id,
      },
    });
    const changer = (
      await api.call("POST", "/api/v1/auth/login", {
        body: { email: "c@example.test", password: "Pa55word!" },
      })
    ).json.access_token as string;
    for (const [action, body] of [
      ["change-password", { password: "An0ther-one!" }],
      ["assign-role", { role_id: 2 }],
      ["change-status", { status: "active" }],
    ] as const) {
      const res = await api.call("POST", `/api/v1/staff/${id}/${action}`, { token: changer, body });
      expect(res.status, action).toBe(403);
    }
  });
});
