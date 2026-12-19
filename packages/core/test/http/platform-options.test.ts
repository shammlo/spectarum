import { describe, expect, it } from "vitest";
import {
  auth,
  type ConfigError,
  EventuallyError,
  eventually,
  HostNotAllowedError,
  HttpClient,
  ReadOnlyError,
  type Redactor,
  type ResolvedPlatform,
  resolveConfig,
  type SpectarumConfig,
  type TransportRequest,
} from "../../src/index.js";
import { hostProblem } from "../../src/internal.js";

/** A transport that records each request and answers with `answer(request)`, else 200 `{}`. */
function recording(
  answer?: (request: TransportRequest) => { status: number; headers?: Record<string, string> },
) {
  const sent: TransportRequest[] = [];
  return {
    sent,
    transport: {
      async send(request: TransportRequest) {
        sent.push(request);
        const { status, headers = {} } = answer?.(request) ?? { status: 200 };
        return { status, headers, body: "{}" };
      },
    },
  };
}

const platform = (config: SpectarumConfig): ResolvedPlatform =>
  resolveConfig(config, { env: {} }).platforms.api as ResolvedPlatform;

const issuesOf = (config: SpectarumConfig) => {
  try {
    resolveConfig(config, { env: {} });
  } catch (error) {
    return (error as ConfigError).issues.map((issue) => issue.path);
  }
  return [];
};

describe("auth.basic", () => {
  it("sends the pair base64-encoded, and masks the password and the pair", async () => {
    const config = resolveConfig({
      platforms: {
        api: { baseUrl: "http://api.test", auth: auth.basic("ada", "s3cret-pw") },
      },
    });
    const { sent, transport } = recording();
    const client = new HttpClient({ platform: config.platforms.api, transport });
    const response = await client.get("/me");
    expect(sent[0]?.headers.authorization).toBe(`Basic ${btoa("ada:s3cret-pw")}`);
    expect(JSON.stringify(response.request)).not.toContain(btoa("ada:s3cret-pw"));
    expect(client.redactor.redact("pw s3cret-pw")).toBe("pw [redacted]");
  });
});

describe("readOnly", () => {
  it("refuses writes before they are sent, and lets reads through", async () => {
    const { sent, transport } = recording();
    const client = new HttpClient({
      platform: platform({ platforms: { api: { baseUrl: "http://api.test", readOnly: true } } }),
      transport,
    });
    await expect(client.post("/items", {})).rejects.toBeInstanceOf(ReadOnlyError);
    await expect(client.delete("/items/1")).rejects.toThrow(/readOnly/);
    expect((await client.get("/items")).status).toBe(200);
    expect(sent.map((request) => request.method)).toEqual(["GET"]);
  });

  it("still signs in with a POST", async () => {
    const { sent, transport } = recording((request) =>
      request.url.endsWith("/login") ? { status: 200 } : { status: 200 },
    );
    const config = resolveConfig({
      platforms: {
        api: {
          baseUrl: "http://api.test",
          readOnly: true,
          auth: auth.login({ path: "/login", credentials: { user: "a", password: "pw-1234" } }),
        },
      },
    });
    const answered = {
      async send(request: TransportRequest) {
        sent.push(request);
        return { status: 200, headers: {}, body: JSON.stringify({ token: "tok-123456" }) };
      },
    };
    const client = new HttpClient({ platform: config.platforms.api, transport: answered });
    await client.get("/me");
    expect(sent.map((request) => request.method)).toEqual(["POST", "GET"]);
    void transport;
  });
});

describe("hooks", () => {
  it("adds onRequest's headers to every request and retry, masks sensitive ones, and reports each response", async () => {
    const seen: string[] = [];
    let n = 0;
    const { sent, transport } = recording(() => (n++ === 0 ? { status: 503 } : { status: 200 }));
    const client = new HttpClient({
      platform: platform({
        platforms: {
          api: {
            baseUrl: "http://api.test",
            retry: { delayMs: 0 },
            hooks: {
              onRequest: (request) => ({
                "x-signature": `sig-${request.method}-${request.url.length}`,
                "x-request-id": "req-1",
              }),
              onResponse: (response, request) => {
                seen.push(`${request.method} ${response.status}`);
              },
            },
          },
        },
      }),
      transport,
    });
    await client.get("/items");
    expect(sent.map((request) => request.headers["x-request-id"])).toEqual(["req-1", "req-1"]);
    expect(seen).toEqual(["GET 503", "GET 200"]);
    expect(client.redactor.redact(`x ${sent[0]?.headers["x-signature"]}`)).toBe("x [redacted]");
  });

  it("reports a hook that is not a function, or unknown", () => {
    expect(
      issuesOf({
        platforms: {
          api: { baseUrl: "http://api.test", hooks: { onRequest: 1, before: () => {} } as never },
        },
      }),
    ).toEqual(["platforms.api.hooks.onRequest", "platforms.api.hooks.before"]);
  });
});

describe("redirect", () => {
  it("follows none with `none`, on the platform or on one request", async () => {
    const answer = (request: TransportRequest) =>
      request.url.endsWith("/a") ? { status: 302, headers: { location: "/b" } } : { status: 200 };
    const none = recording(answer);
    const strict = new HttpClient({
      platform: platform({ platforms: { api: { baseUrl: "http://api.test", redirect: "none" } } }),
      transport: none.transport,
    });
    expect((await strict.get("/a")).status).toBe(302);

    const one = recording(answer);
    const plain = new HttpClient({
      platform: platform({ platforms: { api: { baseUrl: "http://api.test" } } }),
      transport: one.transport,
    });
    expect((await plain.get("/a", { redirect: "none" })).status).toBe(302);
    expect((await plain.get("/a")).status).toBe(200);
    expect(
      issuesOf({ platforms: { api: { baseUrl: "http://a.test", redirect: "all" as never } } }),
    ).toEqual(["platforms.api.redirect"]);
  });
});

describe("allowedHosts on every request", () => {
  it("refuses a request whose URL a hook or transport would take elsewhere", async () => {
    const { sent, transport } = recording();
    const config = resolveConfig({
      allowedHosts: ["localhost:3000"],
      platforms: { api: { baseUrl: "http://localhost:3000" } },
    });
    const client = new HttpClient({ platform: config.platforms.api, transport });
    expect((await client.get("/ok")).status).toBe(200);
    // A platform whose base URL changed after resolving (or a bad redirect) is still checked.
    const moved = new HttpClient({
      platform: { ...config.platforms.api, baseUrl: "http://localhost:4000" },
      transport,
    });
    await expect(moved.get("/x")).rejects.toBeInstanceOf(HostNotAllowedError);
    expect(sent).toHaveLength(1);
  });

  it("reads ports, case, trailing dots and IPv6", () => {
    expect(hostProblem("http://localhost:3000/x", ["localhost:3000"])).toBeUndefined();
    expect(hostProblem("http://localhost:4000/x", ["localhost:3000"])).toMatch(/not in/);
    expect(hostProblem("http://localhost:4000/x", ["localhost"])).toBeUndefined();
    expect(hostProblem("https://LOCALHOST./x", ["localhost:443"])).toBeUndefined();
    expect(hostProblem("http://[::1]:3000/x", ["[::1]:3000"])).toBeUndefined();
    expect(hostProblem("http://[::1]:3000/x", ["[::1]"])).toBeUndefined();
    expect(hostProblem("not a url", ["localhost"])).toMatch(/not a URL/);
  });
});

describe("retry jitter and maxElapsedMs", () => {
  it("stops retrying once the next wait would pass maxElapsedMs", async () => {
    const { sent, transport } = recording(() => ({ status: 503 }));
    const client = new HttpClient({
      platform: platform({
        platforms: {
          api: {
            baseUrl: "http://api.test",
            retry: { times: 10, delayMs: 40, jitter: false, maxElapsedMs: 100 },
          },
        },
      }),
      transport,
    });
    const started = Date.now();
    expect((await client.get("/x")).status).toBe(503);
    // 40 + 80 already passes 100: one retry, then no more.
    expect(sent).toHaveLength(2);
    expect(Date.now() - started).toBeLessThan(100);
  });

  it("reports malformed jitter and maxElapsedMs", () => {
    expect(
      issuesOf({
        platforms: {
          api: {
            baseUrl: "http://api.test",
            retry: { jitter: "yes", maxElapsedMs: -1 } as never,
          },
        },
      }),
    ).toEqual(["platforms.api.retry.jitter", "platforms.api.retry.maxElapsedMs"]);
  });
});

describe("redact", () => {
  it("masks the keys and patterns you add, in bodies and text", () => {
    const config = resolveConfig(
      {
        redact: { keys: ["iban", /^x-tenant/], patterns: [/\b\d{3}-\d{2}-\d{4}\b/] },
        platforms: { api: { baseUrl: "http://api.test" } },
      },
      { env: {} },
    );
    const redactor: Redactor = config.redactor;
    expect(redactor.redactDeep({ customerIban: "DE89370400440532013000", name: "Ada" })).toEqual({
      customerIban: "[redacted]",
      name: "Ada",
    });
    expect(redactor.isSensitive("X-Tenant-Id")).toBe(true);
    expect(redactor.redact("ssn 123-45-6789 ok")).toBe("ssn [redacted] ok");
    expect(redactor.redactBody('{"iban":"DE89","n":1}')).toBe('{"iban":"[redacted]","n":1}');
    expect(
      issuesOf({
        redact: { keys: [1], extra: true } as never,
        platforms: { api: { baseUrl: "http://a.test" } },
      }),
    ).toEqual(["redact.extra", "redact.keys"]);
  });
});

describe("eventually", () => {
  it("tries until the check passes, and returns its value", async () => {
    let n = 0;
    const value = await eventually(
      () => {
        n++;
        if (n < 3) throw new Error("not yet");
        return n === 3 ? "done" : false;
      },
      { intervalMs: 1 },
    );
    expect(value).toBe("done");
  });

  it("gives up after timeoutMs with the last error", async () => {
    const error = await eventually(() => false, {
      timeoutMs: 30,
      intervalMs: 5,
      what: "the job",
    }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(EventuallyError);
    expect((error as Error).message).toMatch(
      /^Waited 30 ms for the job \(\d+ tries\); the last: it returned false$/,
    );
  });
});
