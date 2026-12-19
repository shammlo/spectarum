import { createApp, type ErrorFormat } from "@spectarum-examples/demo-api";
import { DEMO_USERS } from "@spectarum-examples/demo-api/credentials";
import { describe, expect, it } from "vitest";
import { auth, fetchTransport, fieldIssues, HttpClient, Secret } from "../../src/index.js";

const client = (errorFormat: ErrorFormat) => {
  const app = createApp({ errorFormat });
  return new HttpClient({
    platform: {
      name: "admin",
      baseUrl: "http://store.test",
      prefix: "/api/v1",
      headers: {},
      timeoutMs: 5000,
    },
    transport: fetchTransport({ fetch: (request) => Promise.resolve(app.fetch(request)) }),
    auth: auth.login({
      path: "/auth/login",
      credentials: {
        email: DEMO_USERS.admin.email,
        password: new Secret(DEMO_USERS.admin.password),
      },
    }),
  });
};

describe.each(["drf", "problem"] as const)("demo API errors in %s format", (format) => {
  it("normalizes validation errors to the same kinds", async () => {
    const api = client(format);
    const res = await api.post("/products", {
      name: "x".repeat(151),
      sku: "LAMP-001",
      price: -1,
      category_id: 999,
    });
    expect(res.error).toMatchObject({ status: 422, category: "validation" });
    const kinds = Object.fromEntries(res.error?.fields.map((f) => [f.path, f.kind]) ?? []);
    expect(kinds).toEqual({
      name: "too_long",
      price: "too_small",
      sku: "duplicate",
      category_id: "unknown_reference",
    });
    expect(fieldIssues(res.error, "name", "too_long")[0]?.limit).toBe(150);
  });

  it("normalizes nested list errors", async () => {
    const res = await client(format).post("/orders", { items: [{ product_id: 1, quantity: 0 }] });
    expect(fieldIssues(res.error, "items.0.quantity", "too_small")).toHaveLength(1);
  });

  it("categorizes auth and not-found errors", async () => {
    const api = client(format);
    expect((await api.get("/products", { auth: false })).error).toMatchObject({
      category: "unauthenticated",
      message: "Authentication credentials were not provided.",
    });
    expect((await api.get("/products/9999")).error?.category).toBe("not_found");
  });
});
