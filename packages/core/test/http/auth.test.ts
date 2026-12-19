import { describe, expect, it } from "vitest";
import {
  AuthError,
  auth,
  HttpClient,
  REDACTED,
  type ResolvedPlatform,
  Secret,
  type Transport,
  type TransportRequest,
} from "../../src/index.js";
import { rejection } from "./rejection.js";

const platform: ResolvedPlatform = {
  name: "api",
  baseUrl: "https://api.test",
  prefix: "/v1",
  headers: {},
  timeoutMs: 1000,
};

const json = (status: number, body: unknown) => ({
  status,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

/** A fake API: tokens are `tok-<n>`; only the latest one is valid. */
function fakeApi() {
  const calls: TransportRequest[] = [];
  let issued = 0;
  const transport: Transport = {
    async send(request) {
      calls.push(request);
      await new Promise((resolve) => setTimeout(resolve, 1));
      if (request.url.endsWith("/v1/login")) {
        issued += 1;
        return json(200, { access_token: `tok-${issued}` });
      }
      return request.headers.authorization === `Bearer tok-${issued}`
        ? json(200, { ok: true })
        : json(401, { detail: "Token has expired." });
    },
  };
  return {
    transport,
    calls,
    logins: () => calls.filter((c) => c.url.endsWith("/login")).length,
    expireAll: () => {
      issued += 1000;
    },
  };
}

const credentials = { email: "qa@example.test", password: new Secret("hunter2-pass") };

describe("auth.login", () => {
  it("logs in once and reuses the token", async () => {
    const api = fakeApi();
    const client = new HttpClient({
      platform,
      transport: api.transport,
      auth: auth.login({ path: "/login", credentials }),
    });
    await Promise.all([client.get("/a"), client.get("/b"), client.get("/c")]);
    expect(api.logins()).toBe(1);
    const login = api.calls.find((c) => c.url.endsWith("/login"));
    expect(JSON.parse(login?.body as string)).toEqual({
      email: "qa@example.test",
      password: "hunter2-pass",
    });
  });

  it("logs in again once when the token expires, shared by concurrent requests", async () => {
    const api = fakeApi();
    const client = new HttpClient({
      platform,
      transport: api.transport,
      auth: auth.login({ path: "/login", credentials }),
    });
    await client.get("/warm-up");
    api.expireAll();
    const results = await Promise.all([client.get("/a"), client.get("/b"), client.get("/c")]);
    expect(results.map((r) => r.status)).toEqual([200, 200, 200]);
    expect(api.logins()).toBe(2);
  });

  it("does not retry requests sent with auth: false", async () => {
    const api = fakeApi();
    const client = new HttpClient({
      platform,
      transport: api.transport,
      auth: auth.login({ path: "/login", credentials }),
    });
    const res = await client.get("/a", { auth: false });
    expect(res.status).toBe(401);
    expect(api.logins()).toBe(0);
    expect(api.calls[0]?.headers.authorization).toBeUndefined();
  });

  it("finds tokens at custom paths and in custom headers", async () => {
    const seen: TransportRequest[] = [];
    const transport: Transport = {
      async send(request) {
        seen.push(request);
        return request.url.endsWith("/login")
          ? json(200, { result: { jwt: "custom-token" } })
          : json(200, {});
      },
    };
    const client = new HttpClient({
      platform,
      transport,
      auth: auth.login({
        path: "/login",
        credentials,
        token: "result.jwt",
        header: "X-Session",
        scheme: "",
      }),
    });
    await client.get("/a");
    expect(seen[1]?.headers["x-session"]).toBe("custom-token");
  });

  it("explains failed logins without leaking the password", async () => {
    const transport: Transport = {
      async send() {
        return json(400, { password: ["hunter2-pass is wrong"] });
      },
    };
    const client = new HttpClient({
      platform,
      transport,
      auth: auth.login({ path: "/login", credentials }),
    });
    const error = await client.get("/a").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AuthError);
    expect((error as Error).message).toMatch(/failed with 400/);
    expect((error as Error).message).not.toContain("hunter2-pass");
  });

  it("says where it looked when no token is found", async () => {
    const transport: Transport = {
      async send() {
        return json(200, { user: {} });
      },
    };
    const client = new HttpClient({
      platform,
      transport,
      auth: auth.login({ path: "/login", credentials }),
    });
    await expect(client.get("/a")).rejects.toThrow(/no token was found at any of access_token/);
  });
});

describe("auth.bearer and auth.apiKey", () => {
  it("send fixed credentials and redact them from errors", async () => {
    const seen: TransportRequest[] = [];
    const transport: Transport = {
      async send(request) {
        seen.push(request);
        return json(500, { echoed: request.headers["x-api-key"] });
      },
    };
    const keyed = new HttpClient({
      platform,
      transport,
      auth: auth.apiKey("X-Api-Key", new Secret("key-abcdef")),
    });
    const error = await rejection<Error>(keyed.get("/a", { expect: 200 }));
    expect(seen[0]?.headers["x-api-key"]).toBe("key-abcdef");
    expect(error.message).toContain(REDACTED);
    expect(error.message).not.toContain("key-abcdef");

    await keyed.withAuth(auth.bearer("static-token")).get("/b");
    expect(seen[1]?.headers.authorization).toBe("Bearer static-token");
    expect(seen[1]?.headers["x-api-key"]).toBeUndefined();
  });
});
