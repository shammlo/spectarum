import { readFileSync } from "node:fs";
import { createServer as createHttpServer, request as httpRequest, type Server } from "node:http";
import { createServer as createHttpsServer } from "node:https";
import { type AddressInfo, connect, type Socket } from "node:net";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  type ConfigError,
  createSession,
  defineResource,
  env,
  fetchTransport,
  HttpClient,
  type ResolvedPlatform,
  resolveConfig,
  Secret,
  type Transport,
  type TransportRequest,
} from "../../src/index.js";
import { nodeTransport } from "../../src/node/index.js";

const TLS = join(import.meta.dirname, "..", "fixtures", "tls");
const cert = readFileSync(join(TLS, "test-only.crt"), "utf8");
const key = readFileSync(join(TLS, "test-only.key"), "utf8");

const listen = (server: Server) =>
  new Promise<number>((done) =>
    server.listen(0, "127.0.0.1", () => done((server.address() as AddressInfo).port)),
  );

describe("tls and proxy, through nodeTransport()", () => {
  let https: Server;
  let mtls: Server;
  let proxy: Server;
  let plain: Server;
  let httpsPort = 0;
  let mtlsPort = 0;
  let proxyPort = 0;
  let plainPort = 0;
  const proxied: string[] = [];

  beforeAll(async () => {
    https = createHttpsServer({ cert, key }, (req, res) => {
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ path: req.url, secure: true }));
    });
    mtls = createHttpsServer(
      { cert, key, ca: cert, requestCert: true, rejectUnauthorized: false },
      (req, res) => {
        const authorized = (req.socket as unknown as { authorized: boolean }).authorized;
        res.statusCode = authorized ? 200 : 401;
        res.end(JSON.stringify({ authorized }));
      },
    );
    plain = createHttpServer((req, res) => res.end(JSON.stringify({ via: req.url })));
    // A forward proxy: CONNECT tunnels for HTTPS, whole URLs for HTTP. It wants credentials.
    proxy = createHttpServer((req, res) => {
      proxied.push(`${req.method} ${req.url} ${req.headers["proxy-authorization"] ?? "-"}`);
      const target = new URL(req.url ?? "");
      const forward = httpRequest(
        { host: target.hostname, port: target.port, path: target.pathname, method: req.method },
        (answer) => {
          res.writeHead(answer.statusCode ?? 502, answer.headers);
          answer.pipe(res);
        },
      );
      req.pipe(forward);
    });
    proxy.on("connect", (req, client: Socket) => {
      proxied.push(`CONNECT ${req.url} ${req.headers["proxy-authorization"] ?? "-"}`);
      if (req.headers["proxy-authorization"] !== `Basic ${btoa("qa:proxy-pass")}`) {
        client.end("HTTP/1.1 407 Proxy Authentication Required\r\n\r\n");
        return;
      }
      const [host, port] = String(req.url).split(":");
      const upstream = connect(Number(port), host, () => {
        client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
        upstream.pipe(client);
        client.pipe(upstream);
      });
    });
    const ports = await Promise.all([https, mtls, proxy, plain].map(listen));
    [httpsPort = 0, mtlsPort = 0, proxyPort = 0, plainPort = 0] = ports;
  });

  afterAll(() => {
    for (const server of [https, mtls, proxy, plain]) server.close();
  });

  const platformFor = (url: string, extra: Partial<ResolvedPlatform>): ResolvedPlatform => ({
    name: "api",
    baseUrl: url,
    prefix: "",
    headers: {},
    timeoutMs: 5000,
    ...extra,
  });

  it("trusts a private certificate authority", async () => {
    const client = new HttpClient({
      platform: platformFor(`https://localhost:${httpsPort}`, { tls: { ca: cert } }),
      transport: nodeTransport(),
    });
    const response = await client.get("/hello", { expect: 200 });
    expect(response.body).toEqual({ path: "/hello", secure: true });
  });

  it("refuses an untrusted certificate unless told otherwise", async () => {
    const strict = new HttpClient({
      platform: platformFor(`https://localhost:${httpsPort}`, { tls: {} }),
      transport: nodeTransport(),
    });
    await expect(strict.get("/x")).rejects.toThrow(/self[- ]signed/i);
    const lax = new HttpClient({
      platform: platformFor(`https://localhost:${httpsPort}`, {
        tls: { rejectUnauthorized: false },
      }),
      transport: nodeTransport(),
    });
    expect((await lax.get("/x")).status).toBe(200);
  });

  it("presents a client certificate for mutual TLS", async () => {
    const withCert = new HttpClient({
      platform: platformFor(`https://localhost:${mtlsPort}`, {
        tls: { ca: cert, cert, key: new Secret(key) },
      }),
      transport: nodeTransport(),
    });
    expect((await withCert.get("/")).body).toEqual({ authorized: true });
    const without = new HttpClient({
      platform: platformFor(`https://localhost:${mtlsPort}`, { tls: { ca: cert } }),
      transport: nodeTransport(),
    });
    expect((await without.get("/")).status).toBe(401);
  });

  it("tunnels HTTPS through a proxy with credentials, and masks them", async () => {
    const proxyUrl = `http://qa:proxy-pass@127.0.0.1:${proxyPort}`;
    const config = resolveConfig({
      platforms: {
        api: { baseUrl: `https://localhost:${httpsPort}`, tls: { ca: cert }, proxy: proxyUrl },
      },
    });
    const client = new HttpClient({
      platform: config.platforms.api,
      redactor: config.redactor,
      transport: nodeTransport(),
    });
    const response = await client.get("/through", { expect: 200 });
    expect(response.body).toEqual({ path: "/through", secure: true });
    expect(proxied).toContain(`CONNECT localhost:${httpsPort} Basic ${btoa("qa:proxy-pass")}`);
    expect(config.redactor.redact(`proxy ${proxyUrl}`)).not.toContain("proxy-pass");
  });

  it("sends plain HTTP to the proxy as a whole URL", async () => {
    const client = new HttpClient({
      platform: platformFor(`http://127.0.0.1:${plainPort}`, {
        proxy: `http://127.0.0.1:${proxyPort}`,
      }),
      transport: nodeTransport(),
    });
    expect((await client.get("/plain")).body).toEqual({ via: "/plain" });
    expect(proxied).toContain(`GET http://127.0.0.1:${plainPort}/plain -`);
  });

  it("sends everything else with fetch", async () => {
    const client = new HttpClient({
      platform: platformFor(`http://127.0.0.1:${plainPort}`, {}),
      transport: nodeTransport(),
    });
    expect((await client.get("/direct")).body).toEqual({ via: "/direct" });
  });
});

describe("a transport that cannot apply tls or proxy", () => {
  it("refuses to send rather than send without them", async () => {
    const client = new HttpClient({
      platform: {
        name: "api",
        baseUrl: "https://api.test",
        prefix: "",
        headers: {},
        timeoutMs: 1000,
        tls: { rejectUnauthorized: false },
      },
      transport: fetchTransport({ fetch: async () => new Response("{}") }),
    });
    await expect(client.get("/x")).rejects.toThrow(/sets `tls`.*nodeTransport\(\)/);
  });
});

describe("platform tls, proxy and maxConcurrency options", () => {
  const resolve = (api: Record<string, unknown>, source: Record<string, string> = {}) =>
    resolveConfig({ platforms: { api: { baseUrl: "https://api.test", ...api } } }, { env: source });
  const issues = (api: Record<string, unknown>) => {
    try {
      resolve(api);
      return [];
    } catch (error) {
      return (error as ConfigError).issues.map((issue) => `${issue.path}: ${issue.message}`);
    }
  };

  it("reports bad values with their path", () => {
    expect(issues({ tls: { ca: 3, verify: false, rejectUnauthorized: "no" } })).toEqual([
      "platforms.api.tls.verify: unknown option (expected one of: ca, cert, key, passphrase, rejectUnauthorized)",
      "platforms.api.tls.ca: must be PEM text or env.secret()",
      "platforms.api.tls.rejectUnauthorized: must be true or false",
    ]);
    expect(issues({ tls: { cert: "pem" } })).toEqual([
      "platforms.api.tls: a client certificate needs both `cert` and `key`",
    ]);
    expect(issues({ proxy: "socks5://proxy:1080" })).toEqual([
      "platforms.api.proxy: must be an http:// or https:// proxy URL",
    ]);
    expect(issues({ proxy: "not a url with secret-pass" })).toEqual([
      "platforms.api.proxy: must be an absolute http(s) URL",
    ]);
    expect(issues({ maxConcurrency: 0 })).toEqual([
      "platforms.api.maxConcurrency: must be a whole number above 0",
    ]);
  });

  it("masks the key and passphrase even as plain strings", () => {
    const config = resolve(
      { tls: { cert: "CERT", key: env.secret("TLS_KEY"), passphrase: "open-sesame" } },
      { TLS_KEY: "-----BEGIN KEY-----abc" },
    );
    expect(config.redactor.redact("-----BEGIN KEY-----abc open-sesame")).toBe(
      "[redacted] [redacted]",
    );
  });
});

describe("maxConcurrency", () => {
  it("lets at most that many requests be in flight on the platform", async () => {
    let active = 0;
    let most = 0;
    const transport: Transport = {
      async send() {
        active++;
        most = Math.max(most, active);
        await new Promise((done) => setTimeout(done, 5));
        active--;
        return { status: 200, headers: {}, body: "" };
      },
    };
    const config = resolveConfig({
      platforms: { api: { baseUrl: "https://api.test", maxConcurrency: 2 } },
    });
    // Two clients on one platform share its limit, as a worker's clients do.
    const one = new HttpClient({ platform: config.platforms.api, transport });
    const two = new HttpClient({ platform: config.platforms.api, transport });
    await Promise.all(
      Array.from({ length: 10 }, (_, i) => (i % 2 ? one : two).get(`/r/${i}`, { expect: 200 })),
    );
    expect(most).toBe(2);
  });
});

describe("per-test headers", () => {
  const products = defineResource({ platform: "admin", path: "/products", list: true });

  it("go with every request the test sends, its users' too, and can change", async () => {
    const calls: TransportRequest[] = [];
    const transport: Transport = {
      async send(request) {
        calls.push(request);
        return { status: 200, headers: { "content-type": "application/json" }, body: "[]" };
      },
    };
    const config = resolveConfig({
      platforms: { admin: { baseUrl: "https://api.test", headers: { "x-app": "qa" } } },
    });
    const session = createSession(config, { products }, { transport });
    const test = session.test({ headers: { "X-Tenant-Id": "t-1" } });
    await test.api.products.list();
    test.headers({ "accept-language": "ar", "x-tenant-id": undefined });
    await test.api.products.list();
    test.headers({ authorization: new Secret("Bearer tenant-token-123") });
    const response = await test.api.products.list();
    const other = session.test();
    await other.api.products.list();

    expect(calls[0]?.headers).toMatchObject({ "x-app": "qa", "x-tenant-id": "t-1" });
    expect(calls[1]?.headers["accept-language"]).toBe("ar");
    expect(calls[1]?.headers).not.toHaveProperty("x-tenant-id");
    expect(response.request.headers.authorization).toBe("[redacted]");
    expect(config.redactor.redact("Bearer tenant-token-123")).not.toContain("tenant-token");
    expect(calls[3]?.headers).not.toHaveProperty("accept-language");
    expect(() => test.headers({ "bad header": "x" })).toThrow(/not a valid header name/);
    await test.close();
    await other.close();
  });
});
