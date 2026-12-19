import { describe, expect, it } from "vitest";
import {
  AuthError,
  auth,
  ConfigError,
  env,
  HttpClient,
  type ResolvedPlatform,
  resolveConfig,
  Secret,
  type Transport,
  type TransportRequest,
  type TransportResponse,
} from "../../src/index.js";
import { jwtExpiry, parseSetCookies, splitSetCookie, tokenExpiry } from "../../src/internal.js";

const platform: ResolvedPlatform = {
  name: "api",
  baseUrl: "https://api.test",
  prefix: "/v1",
  headers: {},
  timeoutMs: 1000,
};

const json = (status: number, body: unknown, extra: Partial<TransportResponse> = {}) => ({
  status,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
  ...extra,
});

function recorder(answer: (request: TransportRequest) => TransportResponse) {
  const calls: TransportRequest[] = [];
  const transport: Transport = {
    async send(request) {
      calls.push(request);
      return answer(request);
    },
  };
  return { calls, transport };
}

/** A JWT whose `exp` is `exp` (seconds); the signature is not checked by anyone here. */
function jwt(exp: number): string {
  const part = (value: unknown) =>
    btoa(JSON.stringify(value)).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
  return `${part({ alg: "none" })}.${part({ sub: "qa", exp })}.signature`;
}

describe("auth.oauth2ClientCredentials", () => {
  const options = {
    tokenUrl: "https://idp.test/oauth/token",
    clientId: "spectarum-qa",
    clientSecret: new Secret("client-secret-value"),
    scope: ["orders.read", "orders.write"],
  };

  it("posts the grant as a form to the token URL and sends the token", async () => {
    let issued = 0;
    const { calls, transport } = recorder((request) =>
      request.url === options.tokenUrl
        ? json(200, { access_token: `at-${++issued}`, expires_in: 3600 })
        : json(200, { ok: true }),
    );
    const client = new HttpClient({
      platform,
      transport,
      auth: auth.oauth2ClientCredentials({ ...options, params: { audience: "https://api.test" } }),
    });
    await client.get("/orders");
    await client.get("/orders");

    const [grant, first, second] = calls;
    expect(grant?.method).toBe("POST");
    expect(grant?.headers["content-type"]).toBe("application/x-www-form-urlencoded");
    expect(Object.fromEntries(new URLSearchParams(String(grant?.body)))).toEqual({
      grant_type: "client_credentials",
      scope: "orders.read orders.write",
      audience: "https://api.test",
      client_id: "spectarum-qa",
      client_secret: "client-secret-value",
    });
    expect(first?.headers.authorization).toBe("Bearer at-1");
    expect(second?.headers.authorization).toBe("Bearer at-1");
    expect(calls).toHaveLength(3);
  });

  it("sends the client as Basic auth with clientAuth: basic, and masks the pair", async () => {
    const { calls, transport } = recorder((request) =>
      request.url === options.tokenUrl
        ? json(200, { access_token: "at-basic-token" })
        : json(200, {}),
    );
    const client = new HttpClient({
      platform,
      transport,
      auth: auth.oauth2ClientCredentials({ ...options, clientAuth: "basic" }),
    });
    await client.get("/orders");
    const grant = calls[0] as TransportRequest;
    const encoded = btoa("spectarum-qa:client-secret-value");
    expect(grant.headers.authorization).toBe(`Basic ${encoded}`);
    expect(String(grant.body)).not.toContain("client_secret");
    expect(client.redactor.redact(`x ${encoded} at-basic-token`)).not.toMatch(/client|at-basic/);
  });

  it("fetches a new token before the current one expires", async () => {
    let issued = 0;
    const { calls, transport } = recorder((request) =>
      request.url === options.tokenUrl
        ? json(200, { access_token: `at-${++issued}`, expires_in: 1 })
        : json(200, {}),
    );
    // The token lives 1 s; renewing 30 s ahead means every request gets a fresh one.
    const client = new HttpClient({
      platform,
      transport,
      auth: auth.oauth2ClientCredentials(options),
    });
    await client.get("/a");
    await client.get("/b");
    expect(calls.map((call) => call.headers.authorization ?? "grant")).toEqual([
      "grant",
      "Bearer at-1",
      "grant",
      "Bearer at-2",
    ]);
  });

  it("refuses a token URL outside allowedHosts", async () => {
    const { calls, transport } = recorder(() => json(200, { access_token: "x-token" }));
    const client = new HttpClient({
      platform: { ...platform, allowedHosts: ["api.test"] },
      transport,
      auth: auth.oauth2ClientCredentials(options),
    });
    await expect(client.get("/orders")).rejects.toThrow(/idp\.test is not in allowedHosts/);
    expect(calls).toHaveLength(0);
  });

  it("says why the token request failed, the secret masked", async () => {
    const { transport } = recorder(() =>
      json(401, { error: "invalid_client", echoed: "client-secret-value" }),
    );
    const client = new HttpClient({
      platform,
      transport,
      auth: auth.oauth2ClientCredentials(options),
    });
    const error = await client.get("/orders").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AuthError);
    expect(String(error)).toContain("invalid_client");
    expect(String(error)).not.toContain("client-secret-value");
  });

  it("reports a missing client secret as a config issue with its path", () => {
    const read = () =>
      resolveConfig(
        {
          platforms: {
            api: {
              baseUrl: "https://api.test",
              auth: auth.oauth2ClientCredentials({
                ...options,
                clientSecret: env.secret("CLIENT_SECRET"),
              }),
            },
          },
        },
        { env: {} },
      );
    expect(read).toThrow(ConfigError);
    expect(read).toThrow(/platforms\.api\.auth\.clientSecret/);
  });

  it("rejects an unknown clientAuth", () => {
    expect(() => auth.oauth2ClientCredentials({ ...options, clientAuth: "jwt" as never })).toThrow(
      /clientAuth must be "body" or "basic"/,
    );
  });
});

describe("auth.cookieSession", () => {
  /** A Django-like API: a CSRF cookie first, a login that redirects, a session cookie. */
  function djangoApi() {
    let sessions = 0;
    const { calls, transport } = recorder((request) => {
      if (request.url.endsWith("/v1/auth/csrf/")) {
        return json(200, {}, { cookies: ["csrftoken=csrf-1111; Path=/; SameSite=Lax"] });
      }
      if (request.url.endsWith("/v1/auth/login/")) {
        if (request.headers["x-csrftoken"] !== "csrf-1111") return json(403, { detail: "CSRF" });
        if (!request.headers.cookie?.includes("csrftoken=csrf-1111")) return json(403, {});
        sessions += 1;
        return {
          status: 302,
          headers: { location: "/v1/home" },
          body: "",
          cookies: [
            `sessionid=session-${sessions}abc; Path=/; HttpOnly`,
            "csrftoken=csrf-2222; Path=/",
          ],
        };
      }
      return request.headers.cookie === `csrftoken=csrf-2222; sessionid=session-${sessions}abc` &&
        request.headers["x-csrftoken"] === "csrf-2222"
        ? json(200, { ok: true })
        : json(401, { detail: "Not signed in" });
    });
    return { calls, transport, expire: () => (sessions += 100) };
  }

  const strategy = () =>
    auth.cookieSession({
      path: "/auth/login/",
      credentials: { username: "qa", password: new Secret("hunter2-pass") },
      csrf: { from: "/auth/csrf/", cookie: "csrftoken", header: "X-CSRFToken" },
    });

  it("keeps the login's cookies, redirect included, and sends them with the CSRF header", async () => {
    const api = djangoApi();
    const client = new HttpClient({ platform, transport: api.transport, auth: strategy() });
    const response = await client.post("/orders", { item: 1 });
    expect(response.status).toBe(200);
    // csrf, login, the request: the redirect after login is not followed.
    expect(api.calls.map((call) => new URL(call.url).pathname)).toEqual([
      "/v1/auth/csrf/",
      "/v1/auth/login/",
      "/v1/orders",
    ]);
    expect(response.request.headers.cookie).toBe("[redacted]");
    expect(client.redactor.redact("session-1abc csrf-2222")).toBe("[redacted] [redacted]");
  });

  it("signs in again after a 401", async () => {
    const api = djangoApi();
    const client = new HttpClient({ platform, transport: api.transport, auth: strategy() });
    await client.get("/orders", { expect: 200 });
    api.expire();
    await client.get("/orders", { expect: 200 });
    const logins = api.calls.filter((call) => call.url.endsWith("/login/"));
    expect(logins).toHaveLength(2);
  });

  it("sends a form login as a form", async () => {
    const { calls, transport } = recorder((request) =>
      request.url.endsWith("/login")
        ? { status: 204, headers: {}, body: "", cookies: ["sid=abcdef; Path=/"] }
        : json(200, {}),
    );
    const client = new HttpClient({
      platform,
      transport,
      auth: auth.cookieSession({ path: "/login", credentials: { user: "qa" }, form: true }),
    });
    await client.get("/me");
    expect(calls[0]?.headers["content-type"]).toBe("application/x-www-form-urlencoded");
    expect(calls[0]?.body).toBe("user=qa");
    expect(calls[1]?.headers.cookie).toBe("sid=abcdef");
  });

  it("fails clearly when the login sets no cookie", async () => {
    const { transport } = recorder(() => json(200, { token: "abc" }));
    const client = new HttpClient({
      platform,
      transport,
      auth: auth.cookieSession({ path: "/login", credentials: { user: "qa" } }),
    });
    await expect(client.get("/me")).rejects.toThrow(/set no cookie/);
  });

  it("reads the CSRF token from the login body", async () => {
    const { calls, transport } = recorder((request) =>
      request.url.endsWith("/login")
        ? json(200, { csrfToken: "body-csrf-token" }, { cookies: ["sid=abcdef"] })
        : json(200, {}),
    );
    const client = new HttpClient({
      platform,
      transport,
      auth: auth.cookieSession({
        path: "/login",
        credentials: { user: "qa" },
        csrf: { body: "csrfToken", header: "X-XSRF-TOKEN" },
      }),
    });
    await client.post("/orders", {});
    expect(calls[1]?.headers["x-xsrf-token"]).toBe("body-csrf-token");
  });

  it("checks its options", () => {
    expect(() =>
      auth.cookieSession({ path: "/l", credentials: {}, csrf: { header: "X-CSRF" } }),
    ).toThrow(/csrf needs `cookie` or `body`/);
  });
});

describe("cookies", () => {
  it("reads names and values, leaving out deleted ones", () => {
    expect(
      parseSetCookies([
        "sessionid=abc; Path=/; HttpOnly",
        "old=gone; Max-Age=0",
        "empty=; Path=/",
        "csrftoken=x=y; Secure",
      ]),
    ).toEqual({ sessionid: "abc", csrftoken: "x=y" });
  });

  it("splits joined Set-Cookie headers without breaking Expires dates", () => {
    expect(
      splitSetCookie("a=1; Expires=Wed, 21 Oct 2037 07:28:00 GMT; Path=/, b=2; HttpOnly"),
    ).toEqual(["a=1; Expires=Wed, 21 Oct 2037 07:28:00 GMT; Path=/", "b=2; HttpOnly"]);
  });
});

describe("auth.apiKey in a query parameter", () => {
  it("adds the key to every URL and masks it", async () => {
    const { calls, transport } = recorder(() => json(200, {}));
    const client = new HttpClient({
      platform,
      transport,
      auth: auth.apiKey({ query: "api_key" }, new Secret("maps-key-1234")),
    });
    const response = await client.get("/places", { query: { q: "cafe" } });
    expect(calls[0]?.url).toBe("https://api.test/v1/places?q=cafe&api_key=maps-key-1234");
    expect(calls[0]?.headers).not.toHaveProperty("api_key");
    expect(response.request.url).toBe("https://api.test/v1/places?q=cafe&api_key=[redacted]");
  });

  it("is left out with auth: false", async () => {
    const { calls, transport } = recorder(() => json(401, {}));
    const client = new HttpClient({
      platform,
      transport,
      auth: auth.apiKey({ query: "api_key" }, "maps-key-1234"),
    });
    await client.get("/places", { auth: false });
    expect(calls[0]?.url).toBe("https://api.test/v1/places");
  });

  it("needs a parameter name", () => {
    expect(() => auth.apiKey({ query: "" }, "k")).toThrow(/name the query parameter/);
  });
});

describe("refreshBeforeMs", () => {
  it("signs in again before a JWT expires instead of waiting for a 401", async () => {
    let issued = 0;
    const soon = Math.floor(Date.now() / 1000) + 10;
    const { calls, transport } = recorder((request) =>
      request.url.endsWith("/login")
        ? json(200, { token: issued++ === 0 ? jwt(soon) : jwt(soon + 3600) })
        : json(200, {}),
    );
    const client = new HttpClient({
      platform,
      transport,
      auth: auth.login({ path: "/login", credentials: { u: "qa" }, refreshBeforeMs: 60_000 }),
    });
    await client.get("/a"); // first token: expires in 10 s, inside the 60 s window
    await client.get("/b"); // renewed before sending
    await client.get("/c"); // the second lasts an hour
    expect(calls.filter((call) => call.url.endsWith("/login"))).toHaveLength(2);
  });

  it("waits for a 401 when it is not set", async () => {
    const soon = Math.floor(Date.now() / 1000) + 10;
    const { calls, transport } = recorder((request) =>
      request.url.endsWith("/login") ? json(200, { token: jwt(soon) }) : json(200, {}),
    );
    const client = new HttpClient({
      platform,
      transport,
      auth: auth.login({ path: "/login", credentials: { u: "qa" } }),
    });
    await client.get("/a");
    await client.get("/b");
    expect(calls.filter((call) => call.url.endsWith("/login"))).toHaveLength(1);
  });

  it("must be 0 or more", () => {
    expect(() =>
      auth.login({ path: "/l", credentials: {}, refreshBeforeMs: -1 }).headers({} as never),
    ).toThrow(/refreshBeforeMs must be 0 or more/);
  });

  it("reads expiry from expires_in, else from a JWT", () => {
    expect(tokenExpiry("opaque", { expires_in: 60 }, undefined, 1000)).toBe(61_000);
    expect(tokenExpiry("opaque", { data: { expiresIn: 5 } }, undefined, 0)).toBe(5000);
    expect(tokenExpiry("opaque", { ttl: 5 }, "ttl", 0)).toBe(5000);
    expect(tokenExpiry(jwt(2000), {}, undefined, 0)).toBe(2_000_000);
    expect(tokenExpiry("opaque", {}, undefined, 0)).toBeUndefined();
    expect(jwtExpiry("a.b.c")).toBeUndefined();
  });
});
