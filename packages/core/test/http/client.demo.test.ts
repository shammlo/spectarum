import { createApp } from "@spectarum-examples/demo-api";
import { DEMO_PARTNER_KEY, DEMO_USERS } from "@spectarum-examples/demo-api/credentials";
import { beforeEach, describe, expect, it } from "vitest";
import {
  auth,
  defineConfig,
  env,
  fetchTransport,
  HttpClient,
  HttpStatusError,
  resolveConfig,
  Secret,
  TransportError,
} from "../../src/index.js";
import { rejection } from "./rejection.js";

let app: ReturnType<typeof createApp>;
let now = Date.UTC(2026, 0, 1);

const config = resolveConfig(
  defineConfig({
    platforms: {
      admin: { baseUrl: "http://store.test", prefix: "/api/v1" },
      partner: {
        baseUrl: "http://store.test",
        prefix: "/api/partner/v1",
        headers: { "X-Api-Key": env.secret("PARTNER_KEY") },
      },
    },
  }),
  { env: { PARTNER_KEY: DEMO_PARTNER_KEY } },
);

const transport = () => fetchTransport({ fetch: (request) => Promise.resolve(app.fetch(request)) });

const adminLogin = () =>
  auth.login({
    path: "/auth/login",
    credentials: { email: DEMO_USERS.admin.email, password: new Secret(DEMO_USERS.admin.password) },
  });

const admin = () =>
  new HttpClient({
    platform: config.platforms.admin,
    transport: transport(),
    auth: adminLogin(),
    response: { unwrap: "data", keys: "camel" },
    requestKeys: "snake",
    redactor: config.redactor,
  });

beforeEach(() => {
  now = Date.UTC(2026, 0, 1);
  app = createApp({ tokenTtlSeconds: 60, now: () => now });
});

describe("HttpClient against the demo API", () => {
  it("logs in, unwraps `data` and converts keys both ways", async () => {
    const client = admin();
    const created = await client.post<{ id: number; name: string; imageUrl: string | null }>(
      "/categories",
      { name: "Studio Lighting", imageUrl: null },
      { expect: 201 },
    );
    expect(created.body).toMatchObject({ name: "Studio Lighting", imageUrl: null });
    expect(created.raw).toMatchObject({ data: { image_url: null } });

    const list = await client.get<unknown[]>("/categories", {
      query: { search: "Studio Lighting" },
    });
    expect(list.body).toHaveLength(1);
    expect(list.raw).toMatchObject({ meta: { total: 1 } });
  });

  it("hands out its auth headers, signing in first, for a browser to use", async () => {
    const client = admin();
    const headers = await client.authHeaders();
    expect(headers.authorization).toMatch(/^Bearer \S+$/);
    const token = (headers.authorization as string).slice("Bearer ".length);
    // The same token the client sends: a browser given it is signed in as the admin.
    const me = await app.fetch(
      new Request("http://demo.test/api/v1/categories", {
        headers: { authorization: `Bearer ${token}` },
      }),
    );
    expect(me.status).toBe(200);
    expect(await client.authHeaders()).toEqual(headers);
    expect(await client.withAuth(null).authHeaders()).toEqual({});
  });

  it("logs in again transparently when the token expires", async () => {
    const client = admin();
    await client.get("/categories", { expect: 200 });
    now += 61_000;
    const res = await client.get("/categories");
    expect(res.status).toBe(200);
  });

  it("returns error bodies untouched and explains unexpected statuses", async () => {
    const client = admin();
    const res = await client.post("/categories", { name: "" });
    expect(res.status).toBe(422);
    expect(res.body).toMatchObject({ name: expect.any(Array) });

    const error = await rejection<HttpStatusError>(
      client.post("/categories", { name: "" }, { expect: 201 }),
    );
    expect(error).toBeInstanceOf(HttpStatusError);
    expect(error.message).toMatch(
      /POST http:\/\/store\.test\/api\/v1\/categories → 422 \(expected 201\)/,
    );
  });

  it("can send requests without auth to test 401s", async () => {
    const res = await admin().get("/categories", { auth: false });
    expect(res.status).toBe(401);
    expect(res.body).toMatchObject({ code: "not_authenticated" });
  });

  it("uploads multipart forms", async () => {
    const client = admin();
    const category = await client.post<{ id: number }>(
      "/categories",
      { name: "Desks" },
      { expect: 201 },
    );
    const form = new FormData();
    form.append(
      "image",
      new Blob([new Uint8Array([137, 80, 78, 71])], { type: "image/png" }),
      "desk.png",
    );
    const res = await client.request<{ imageUrl: string }>(
      "POST",
      `/categories/${category.body.id}/image`,
      {
        form,
        expect: 200,
      },
    );
    expect(res.body.imageUrl).toMatch(/desk\.png$/);
  });

  it("sends platform headers (API keys) and keeps them out of errors", async () => {
    const partner = new HttpClient({
      platform: config.platforms.partner,
      transport: transport(),
      redactor: config.redactor,
    });
    const res = await partner.get<{ data: unknown[] }>("/products", { expect: 200 });
    expect(Array.isArray(res.body.data)).toBe(true);

    const bad = new HttpClient({
      platform: config.platforms.admin,
      transport: transport(),
      redactor: config.redactor,
    });
    const error = await rejection<Error>(
      bad.get("/categories", {
        headers: { authorization: `Bearer ${DEMO_PARTNER_KEY}` },
        expect: 200,
      }),
    );
    expect(error.message).not.toContain(DEMO_PARTNER_KEY);
  });

  it("reports network failures as TransportError", async () => {
    const offline = fetchTransport({
      fetch: () => Promise.reject(new TypeError("fetch failed: ECONNREFUSED")),
    });
    const client = new HttpClient({ platform: config.platforms.admin, transport: offline });
    const error = await rejection<TransportError>(client.get("/categories"));
    expect(error).toBeInstanceOf(TransportError);
    expect(error.timedOut).toBe(false);
    expect(error.message).toBe(
      "GET http://store.test/api/v1/categories failed: fetch failed: ECONNREFUSED",
    );
  });

  it("enforces timeouts even when the handler ignores the abort signal", async () => {
    const hanging = fetchTransport({
      // An in-process handler that never answers and ignores the abort signal.
      fetch: () => new Promise<Response>(() => {}),
    });
    const client = new HttpClient({
      platform: { ...config.platforms.admin, timeoutMs: 20 },
      transport: hanging,
    });
    const error = await rejection<TransportError>(client.get("/categories"));
    expect(error).toBeInstanceOf(TransportError);
    expect(error.timedOut).toBe(true);
    expect(error.message).toMatch(/timed out after 20 ms/);
  });
});

describe("query parameters", () => {
  it("sends camelCase names in snake_case when requestKeys is snake", async () => {
    const client = admin();
    const response = await client.get("/products", {
      query: { categoryId: 1, page_size: 2, price__gte: 0 },
      expect: 200,
    });
    expect(response.request.url).toContain("category_id=1");
    expect(response.request.url).toContain("page_size=2");
    expect(response.request.url).toContain("price__gte=0");
    expect(response.body).toHaveLength(2);
  });
});
