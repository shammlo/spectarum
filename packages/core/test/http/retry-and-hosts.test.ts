import { describe, expect, it } from "vitest";
import { redirected, retryDelay } from "../../src/http/client.js";
import { type ConfigError, HttpClient, resolveConfig, TransportError } from "../../src/index.js";
import { hostProblem } from "../../src/internal.js";

/** A transport that answers the statuses given, in order, and counts the requests. */
function answering(...statuses: number[]) {
  const sent: string[] = [];
  return {
    sent,
    transport: {
      async send(request: { url: string }) {
        sent.push(request.url);
        const status = statuses[Math.min(sent.length - 1, statuses.length - 1)] as number;
        return { status, headers: status === 429 ? { "retry-after": "0" } : {}, body: "{}" };
      },
    },
  };
}

const issuesOf = (config: Parameters<typeof resolveConfig>[0]) => {
  try {
    resolveConfig(config, { env: {} });
  } catch (error) {
    return (error as ConfigError).issues;
  }
  return [];
};

describe("retry", () => {
  it("sends a request again on 429 and 503, up to `times`, then answers the last", async () => {
    const config = resolveConfig({
      platforms: { api: { baseUrl: "http://api.test", retry: { times: 2, delayMs: 0 } } },
    });
    const ok = answering(429, 503, 200);
    const client = new HttpClient({ platform: config.platforms.api, transport: ok.transport });
    expect((await client.get("/items")).status).toBe(200);
    expect(ok.sent).toHaveLength(3);

    const busy = answering(429);
    const gives = new HttpClient({ platform: config.platforms.api, transport: busy.transport });
    expect((await gives.get("/items")).status).toBe(429);
    expect(busy.sent).toHaveLength(3);
  });

  it("retries nothing without `retry`, and only the statuses in `on`", async () => {
    const plain = resolveConfig({ platforms: { api: { baseUrl: "http://api.test" } } });
    const once = answering(429, 200);
    await new HttpClient({ platform: plain.platforms.api, transport: once.transport }).get("/");
    expect(once.sent).toHaveLength(1);

    const only = resolveConfig({
      platforms: { api: { baseUrl: "http://api.test", retry: { on: [502], delayMs: 0 } } },
    });
    const other = answering(503, 200);
    await new HttpClient({ platform: only.platforms.api, transport: other.transport }).get("/");
    expect(other.sent).toHaveLength(1);
  });

  it("waits what Retry-After says, else doubles the delay, never past 30 s", () => {
    const at = (value: string) => ({ headers: { "retry-after": value } });
    expect(retryDelay(at("2"), 1000, 1)).toBe(2000);
    expect(retryDelay(at("Thu, 01 Jan 1970 00:00:05 GMT"), 1000, 1, 1000)).toBe(4000);
    expect(retryDelay({ headers: {} }, 500, 3)).toBe(2000);
    expect(retryDelay(at("3600"), 1000, 1)).toBe(30_000);
  });

  it("reports a malformed retry", () => {
    expect(
      issuesOf({
        platforms: {
          api: { baseUrl: "http://api.test", retry: { times: 0, on: ["x"], wait: 1 } as never },
        },
      }).map((issue) => issue.path),
    ).toEqual(["platforms.api.retry.wait", "platforms.api.retry.on", "platforms.api.retry.times"]);
    // Not a list: an issue, not a crash.
    expect(
      issuesOf({
        platforms: { api: { baseUrl: "http://api.test", retry: { on: 429 } as never } },
      }).map((issue) => issue.path),
    ).toEqual(["platforms.api.retry.on"]);
  });

  it("resends a POST only after a 429, unless `methods` says it may", async () => {
    const config = resolveConfig({
      platforms: { api: { baseUrl: "http://api.test", retry: { delayMs: 0 } } },
    });
    const busy = answering(503, 201);
    const post = new HttpClient({ platform: config.platforms.api, transport: busy.transport });
    expect((await post.post("/items", {})).status).toBe(503);
    expect(busy.sent).toHaveLength(1);

    const limited = answering(429, 201);
    const login = new HttpClient({ platform: config.platforms.api, transport: limited.transport });
    expect((await login.post("/auth/login", {})).status).toBe(201);
    expect(limited.sent).toHaveLength(2);

    const allowed = resolveConfig({
      platforms: {
        api: { baseUrl: "http://api.test", retry: { delayMs: 0, methods: ["post"] } },
      },
    });
    const again = answering(503, 201);
    const sent = new HttpClient({ platform: allowed.platforms.api, transport: again.transport });
    expect((await sent.post("/items", {})).status).toBe(201);
  });

  it("resends after a refused connection, any method; another network error only GETs; a timeout never", async () => {
    const config = resolveConfig({
      platforms: { api: { baseUrl: "http://api.test", retry: { delayMs: 0 } } },
    });
    const failing = (...errors: (TransportError | undefined)[]) => {
      let n = 0;
      return {
        count: () => n,
        transport: {
          async send() {
            const error = errors[n++];
            if (error) throw error;
            return { status: 200, headers: {}, body: "{}" };
          },
        },
      };
    };
    const target = { method: "POST" as const, url: "http://api.test/x" };
    const refused = new TransportError("connect ECONNREFUSED 127.0.0.1:3000", target, false);
    const reset = new TransportError("socket hang up", target, false);
    const timedOut = new TransportError("timed out after 10 ms", target, true);
    const client = (t: ReturnType<typeof failing>) =>
      new HttpClient({ platform: config.platforms.api, transport: t.transport });

    const a = failing(refused);
    expect((await client(a).post("/x", {})).status).toBe(200);
    const b = failing(reset);
    await expect(client(b).post("/x", {})).rejects.toBe(reset);
    const c = failing(reset);
    expect((await client(c).get("/x")).status).toBe(200);
    const d = failing(timedOut);
    await expect(client(d).get("/x")).rejects.toBe(timedOut);
    expect(d.count()).toBe(1);
  });
});

describe("allowedHosts", () => {
  it("refuses a platform whose host is not listed, so nothing runs against it", () => {
    const allowedHosts = ["localhost", /\.test$/];
    expect(
      issuesOf({
        allowedHosts,
        platforms: {
          local: { baseUrl: "http://localhost:3000" },
          staging: { baseUrl: "https://api.staging.test" },
          prod: { baseUrl: "https://api.example.com" },
        },
      }),
    ).toEqual([
      {
        path: "platforms.prod.baseUrl",
        message:
          "api.example.com is not in allowedHosts (localhost, /\\.test$/); nothing runs against it",
      },
    ]);
  });

  it("checks a runner's own URLs, and allows everything when nothing is listed", () => {
    expect(hostProblem("http://127.0.0.1:5173", ["127.0.0.1"])).toBeUndefined();
    expect(hostProblem("https://admin.example.com", ["localhost"])).toMatch(/not in allowedHosts/);
    expect(hostProblem("https://admin.example.com", undefined)).toBeUndefined();
    expect(
      issuesOf({ allowedHosts: [], platforms: { api: { baseUrl: "http://x.test" } } }),
    ).toEqual([{ path: "allowedHosts", message: "must be a list of host names or patterns" }]);
  });
});

describe("redirects", () => {
  const post = {
    method: "POST" as const,
    url: "http://localhost:3000/auth/login",
    headers: { "content-type": "application/json", "x-api-key": "k" },
    body: '{"password":"p"}',
    timeoutMs: 1000,
  };
  const to = (status: number, location: string) => ({ status, headers: { location } });

  it("follows one within the request's origin, as browsers do", () => {
    expect(redirected(post, to(307, "/v2/auth/login"))).toEqual({
      ...post,
      url: "http://localhost:3000/v2/auth/login",
    });
    expect(redirected(post, to(303, "/me"))).toEqual({
      method: "GET",
      url: "http://localhost:3000/me",
      headers: { "x-api-key": "k" },
      timeoutMs: 1000,
    });
  });

  it("never follows one to another origin, so credentials and body stay put", async () => {
    expect(redirected(post, to(307, "http://127.0.0.1:3000/auth/login"))).toBeUndefined();
    expect(redirected(post, to(308, "http://localhost:4000/x"))).toBeUndefined();
    expect(redirected(post, to(302, "https://evil.example/x"))).toBeUndefined();

    const sent: string[] = [];
    const config = resolveConfig({ platforms: { api: { baseUrl: "http://localhost:3000" } } });
    const client = new HttpClient({
      platform: config.platforms.api,
      transport: {
        async send(request) {
          sent.push(request.url);
          return request.url.endsWith("/a")
            ? { status: 302, headers: { location: "/b" }, body: "" }
            : request.url.endsWith("/b")
              ? { status: 307, headers: { location: "http://elsewhere.test/c" }, body: "" }
              : { status: 200, headers: {}, body: "{}" };
        },
      },
    });
    expect((await client.get("/a")).status).toBe(307);
    expect(sent).toEqual(["http://localhost:3000/a", "http://localhost:3000/b"]);
  });
});

describe("allowedHosts patterns", () => {
  it("answers the same every time, whatever the pattern's flags", () => {
    const rules = [/^localhost$/g, /\.test$/y];
    for (let i = 0; i < 4; i++) {
      expect(hostProblem("http://localhost:3000", rules)).toBeUndefined();
    }
  });
});
