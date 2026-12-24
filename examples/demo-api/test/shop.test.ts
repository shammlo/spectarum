import { describe, expect, it } from "vitest";
import { createApp, DEMO_CUSTOMERS, DEMO_USERS } from "../src/app.ts";

type Json = Record<string, unknown>;

/** The shop's API and the admin's, over one store. */
function setup() {
  const app = createApp();
  const call = async (
    method: string,
    path: string,
    { token, body, agent }: { token?: string; body?: unknown; agent?: string } = {},
  ) => {
    const res = await app.request(path, {
      method,
      headers: {
        "content-type": "application/json",
        ...(token && { authorization: `Bearer ${token}` }),
        ...(agent && { "user-agent": agent }),
      },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
    const text = await res.text();
    return { status: res.status, json: (text ? JSON.parse(text) : {}) as Json & { data: Json } };
  };
  const shop = (method: string, path: string, init = {}) =>
    call(method, `/api/customer/v1${path}`, init);
  const admin = (method: string, path: string, init = {}) => call(method, `/api/v1${path}`, init);
  const signIn = async (body: object) =>
    (await shop("POST", "/auth/login", { body })).json.access_token as string;
  return { app, shop, admin, signIn };
}
const ORDER = { items: [{ product_id: 1, quantity: 2 }] };

describe("the shop's own API", () => {
  it("shows anyone what is on sale, at the price they pay", async () => {
    const { shop } = setup();
    const { json } = await shop("GET", "/products");
    const rows = json.data as unknown as Json[];
    expect(rows.map(({ name }) => name)).toEqual([
      "Desk Lamp",
      "Floor Lamp",
      "Oak Chair",
      "Standing Desk",
    ]);
    // 15% off 499.
    expect(rows.at(-1)).toMatchObject({ price: 424.15, category: "Furniture", in_stock: true });
    expect(rows.at(-1)).not.toHaveProperty("stock");
    expect((await shop("GET", "/products/3")).status).toBe(404); // a draft
  });

  it("signs up a customer, once per email, and never answers a password", async () => {
    const { shop, admin, signIn } = setup();
    const body = { name: "Nora New", email: "nora@example.com", password: "long-enough" };
    const made = await shop("POST", "/auth/sign-up", { body });
    expect(made.status).toBe(201);
    expect(made.json.data).not.toHaveProperty("password");
    expect((await shop("POST", "/auth/sign-up", { body })).status).toBe(422);
    const token = await signIn(body);
    expect((await shop("GET", "/me", { token })).json.data).toMatchObject({ name: "Nora New" });

    // The staff see the same customer, without the password.
    const login = await admin("POST", "/auth/login", { body: DEMO_USERS.admin });
    const staff = login.json.access_token as string;
    const seen = await admin("GET", `/customers/${made.json.data.id}`, { token: staff });
    expect(seen.json.data).toMatchObject({ email: body.email });
    expect(JSON.stringify(seen.json)).not.toContain(body.password);
    // Neither side's token opens the other.
    expect((await admin("GET", "/customers", { token })).status).toBe(401);
    expect((await shop("GET", "/orders", { token: staff })).status).toBe(401);
  });

  it("keeps each customer's orders to themselves, and says where one was placed", async () => {
    const { app, shop, signIn } = setup();
    const [lena, omar] = [await signIn(DEMO_CUSTOMERS.lena), await signIn(DEMO_CUSTOMERS.omar)];
    const agent = "SpectarumStore-App/2.0";
    const placed = await shop("POST", "/orders", { token: lena, body: ORDER, agent });
    expect(placed.status).toBe(201);
    expect(placed.json.data).toMatchObject({ total: 79.8, status: "pending" });
    const path = `/orders/${placed.json.data.id}`;
    expect((await shop("GET", path, { token: lena })).status).toBe(200);
    expect((await shop("GET", path, { token: omar })).status).toBe(404);
    expect((await shop("POST", `${path}/cancel`, { token: omar })).status).toBe(404);
    expect((await shop("POST", `${path}/cancel`, { token: lena })).status).toBe(200);

    const web = await shop("POST", "/orders", { token: lena, body: ORDER, agent: "Mozilla/5.0" });
    const from = (id: unknown) => app.store.orders.get(Number(id))?.placed_from;
    expect([from(placed.json.data.id), from(web.json.data.id)]).toEqual(["app", "web"]);
  });

  it("locks an email after wrong passwords, apart from the staff's, and turns an old app away", async () => {
    const { shop } = setup();
    const body = { email: DEMO_CUSTOMERS.lena.email, password: "wrong" };
    const answers = [];
    for (let n = 0; n < 5; n++) answers.push((await shop("POST", "/auth/login", { body })).status);
    expect(answers).toEqual([401, 401, 401, 401, 429]);
    const right = { body: DEMO_CUSTOMERS.lena };
    expect((await shop("POST", "/auth/login", right)).status).toBe(429);
    const old = await shop("GET", "/products", { agent: "SpectarumStore-App/1.9 (Android 14)" });
    expect(old).toMatchObject({ status: 426, json: { code: "update_required" } });
  });
});
