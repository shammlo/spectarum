import { type AddressInfo, createServer } from "node:net";
import { join } from "node:path";
import { DEMO_USERS } from "@spectarum-examples/demo-api/credentials";
import { describe, expect, it } from "vitest";
import { demoApi } from "./demo-api.js";
import { examples, project, run } from "./helpers.js";

const quickstart = join(examples, "quickstart");
const api = demoApi();

const admin = () => ({
  API_URL: api.url,
  API_EMAIL: DEMO_USERS.admin.email,
  API_PASSWORD: DEMO_USERS.admin.password,
});

/** One platform with no sign-in, and a resource of the demo API's. */
const files = (resource: string) => ({
  "spectarum.config.ts": `
import { auth, defineConfig, env } from "@spectarum/core";
export default defineConfig({
  platforms: {
    api: { baseUrl: env.url("API_URL"), prefix: "/api/v1", auth: auth.bearer(env.secret("TOKEN")) },
  },
});
`,
  "resources.ts": `
import { defineResource } from "@spectarum/core";
export const things = defineResource(${resource});
`,
});

describe("spectarum doctor", () => {
  it("passes a project that is ready", async () => {
    const { code, out } = await run(quickstart, ["doctor"], admin());
    expect(out).toContain(`✓ Config: spectarum.config.ts: api (${api.url})`);
    expect(out).toContain("✓ Resources: resources/index.ts: categories");
    expect(out).toContain(`✓ API api: ${api.url} answers`);
    expect(out).toContain("✓ Sign-in api: login: signed in");
    expect(out).toContain("Ready: 6 checks passed.");
    expect(code).toBe(0);
  });

  it("reads each resource's list on every platform, and changes nothing", async () => {
    api.requests.length = 0;
    const { code, out } = await run(join(examples, "demo-qa"), ["doctor"], api.env);
    expect(code).toBe(0);
    expect(out).toContain("✓ Resource products: GET /api/v1/products answers 200");
    expect(out).toContain(
      "✓ Resource partnerProducts: GET /api/partner/v1/products/list answers 200",
    );
    // An order's notes are listed under an order: there is none to ask for.
    expect(out).not.toContain("Resource orderNotes");
    expect(out).toContain("✓ Sign-in partner: api-key: credentials set");
    expect(api.requests.filter((request) => !request.startsWith("GET "))).toEqual([
      "POST /api/v1/auth/login",
      "POST /api/customer/v1/auth/login",
    ]);
  });

  it("warns of operations without a permission when the config tests them in every suite", async () => {
    const config = (suites: string) => `
import { auth, defineConfig } from "@spectarum/core";
export default defineConfig({
  platforms: { api: { baseUrl: "http://localhost:1", auth: auth.bearer("x") } },
  access: { platform: "api", provision: async () => ({ email: "u@b.test", password: "x" }) },
  ${suites}
});
`;
    const own = files(
      `{ platform: "api", path: "/things", create: { permission: "things.add" }, retrieve: true, delete: true }`,
    );
    const on = "suites: { api: { permissions: true } },";
    const warned = await run(project({ ...own, "spectarum.config.ts": config(on) }), [
      "doctor",
      "--offline",
    ]);
    expect(warned.out).toContain("Resource things: retrieve, delete state no `permission`");
    const quiet = await run(project({ ...own, "spectarum.config.ts": config("") }), [
      "doctor",
      "--offline",
    ]);
    expect(quiet.out).not.toContain("`permission`");
  });

  it("names every missing variable, and still looks at the resources", async () => {
    const { code, out } = await run(quickstart, ["doctor"]);
    expect(code).toBe(1);
    for (const name of ["API_URL", "API_EMAIL", "API_PASSWORD"]) {
      expect(out).toContain(`environment variable ${name} is not set`);
    }
    expect(out).toContain("✓ Resources");
  });

  it("explains a refused sign-in without showing the password", async () => {
    const { code, out } = await run(quickstart, ["doctor"], {
      ...admin(),
      API_PASSWORD: "wrong-sekret",
    });
    expect(code).toBe(1);
    expect(out).toMatch(/✗ Sign-in api: Login at \/auth\/login failed with 401/);
    expect(out).not.toContain("wrong-sekret");
  });

  it("says why an API does not answer", async () => {
    // A port that was free a moment ago: nothing listens there.
    const closed = await new Promise<number>((resolve) => {
      const probe = createServer().listen(0, "127.0.0.1", () => {
        const { port } = probe.address() as AddressInfo;
        probe.close(() => resolve(port));
      });
    });
    const { code, out } = await run(quickstart, ["doctor"], {
      ...admin(),
      API_URL: `http://127.0.0.1:${closed}`,
    });
    expect(code).toBe(1);
    expect(out).toMatch(/✗ API api: http:\/\/127\.0\.0\.1:\d+ does not answer: .*ECONNREFUSED/);
    expect(out).not.toContain("Sign-in");
  });

  it("sends nothing with --offline", async () => {
    api.requests.length = 0;
    const { code, out } = await run(quickstart, ["doctor", "--offline"], admin());
    expect(code).toBe(0);
    expect(out).toContain("! API: not checked: --offline");
    expect(api.requests).toEqual([]);
  });

  it("says when the API does not take a token, without showing it", async () => {
    const root = project(files(`{ platform: "api", path: "/categories", list: true }`));
    const { out } = await run(root, ["doctor"], { API_URL: api.url, TOKEN: "sekret-token" });
    expect(out).toContain(
      "✗ Resource things: GET /api/v1/categories/list answers 401: the API does not take these credentials",
    );
    expect(out).not.toContain("sekret-token");
  });

  it("finds a resource whose platform is not in the config", async () => {
    const root = project(files(`{ platform: "shop", path: "/categories", list: true }`));
    const { code, out } = await run(root, ["doctor", "--offline"], {
      API_URL: api.url,
      TOKEN: "t0ken",
    });
    expect(code).toBe(1);
    expect(out).toContain(`✗ Resource things: its platform "shop" is not in the config (api)`);
  });

  it("asks for a runner when none is installed", async () => {
    const root = project(files(`{ platform: "api", path: "/categories", list: true }`));
    const { out } = await run(root, ["doctor", "--offline"], { API_URL: api.url, TOKEN: "t0ken" });
    expect(out).toContain("✗ Runner: none installed; add @spectarum/playwright");
  });

  it("reads .env files, and says when --env names one that is not there", async () => {
    const root = project({
      ...files(`{ platform: "api", path: "/categories", list: true }`),
      ".env": "TOKEN=from-file\n",
      ".env.staging": "API_URL=https://staging.example.test\n",
    });
    const staging = await run(root, ["doctor", "--offline", "--env", "staging"]);
    expect(staging.out).toContain("✓ Environment: read .env, .env.staging");
    expect(staging.out).toContain("api (https://staging.example.test)");
    expect(staging.out).not.toContain("from-file");
    const typo = await run(root, ["doctor", "--offline", "--env", "stagign"], { API_URL: api.url });
    expect(typo.out).toContain(`! Environment: "stagign" has no .env.stagign file here`);
  });

  it("prints JSON, with nothing else on the output", async () => {
    const { code, out } = await run(quickstart, ["doctor", "--json"], admin());
    expect(code).toBe(0);
    const { ok, checks } = JSON.parse(out);
    expect(ok).toBe(true);
    expect(checks).toContainEqual({
      name: "Sign-in api",
      status: "ok",
      detail: "login: signed in",
    });
  });
});
