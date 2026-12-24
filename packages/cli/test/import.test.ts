import { cpSync, existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, onTestFinished } from "vitest";
import { project, run } from "./helpers.js";

const store = fileURLToPath(new URL("./fixtures/store.yaml", import.meta.url));

const config = (platform = `prefix: "/api/v1", response: { unwrap: "data" }`) => `
import { defineConfig } from "@spectarum/core";
export default defineConfig({ platforms: { api: { baseUrl: "http://api.test", ${platform} } } });
`;

/** An OpenAPI document with these paths, as JSON. */
const document = (paths: object, more: object = {}) =>
  JSON.stringify({ openapi: "3.1.0", info: { title: "Test API", version: "1" }, paths, ...more });
const json = (schema: object) => ({ content: { "application/json": { schema } } });
const answers = (schema: object, status = "200") => ({ responses: { [status]: json(schema) } });
const record = (properties: object, required: string[] = Object.keys(properties)) => ({
  type: "object",
  properties: { id: { type: "integer" }, ...properties },
  required: ["id", ...required],
});

/** Imports a document into a new project and gives what it wrote. */
async function imported(text: string, platform = "", args: readonly string[] = []) {
  const root = project({ "spectarum.config.ts": config(platform), "openapi.json": text });
  const ran = await run(root, ["import", "openapi.json", ...args]);
  const read = (file: string) => readFileSync(join(root, file), "utf8");
  return { root, read, ...ran };
}

describe("spectarum import", () => {
  it("writes a project's resources, actions and suites, which list as they are", async () => {
    const root = project({ "spectarum.config.ts": config() });
    const { code, out, err } = await run(root, ["import", store]);
    expect({ code, err }).toEqual({ code: 0, err: "" });
    expect(out).toContain("Spectarum Store: 4 resources");
    expect(out).toContain("table, retrieve, create, update, patch, delete, publish");
    expect(out).toContain("GET /activity: deprecated");
    expect(out).toContain("POST /products/export: not an operation on a record");
    expect(out).toContain("! create needs a real product_id in items");

    const read = (file: string) => readFileSync(join(root, file), "utf8");
    expect(read("resources/index.ts").split("\n").slice(0, 4)).toEqual([
      `export { categories } from "./categories.js";`.replace(".js", ".ts"),
      `export { products } from "./products.ts";`,
      `export { orders } from "./orders.ts";`,
      `export { orderNotes } from "./order-notes.ts";`,
    ]);
    const products = read("resources/products.ts");
    expect(products).toContain(`  path: "/products",
  dependsOn: { category_id: categories },
  table: { pagination: true, filters: { status: "choices" } },
  retrieve: { response: Product },
  create: { body: ProductCreate },
  update: true,
  patch: { body: ProductPatch },
  delete: true,
  sample: ({ unique }) => ({ name: unique("product") }),
`);
    // The API fills a read-only field: no request sends it.
    expect(/ProductCreate = zod\.object\(\{([^}]*)\}/.exec(products)?.[1]).not.toContain("id:");
    expect(read("resources/order-notes.ts")).toContain(`path: "/orders/:orderId/notes",
  dependsOn: { orderId: orders },`);
    expect(read("suites/products.suite.ts")).toContain(
      "crudSuite(products, { actions: [publish] })",
    );

    const listed = await run(root, ["list", "--json"]);
    expect(listed.code).toBe(0);
    const ids = JSON.parse(listed.out).tests.map(({ id }: { id: string }) => id);
    expect(ids).toContain("products/create/rejects-price-of-minus-1");
    expect(ids).toContain("products/table/filters-by-status");
    expect(ids).toContain("notes/create/creates-a-record");
  });

  it("adds to a project: what it has stays, and is what new resources point at", async () => {
    const mine = `import { defineResource } from "@spectarum/core";
export const groups = defineResource({ platform: "api", path: "/categories", create: true, delete: true });
`;
    const root = project({
      "spectarum.config.ts": config(),
      "resources/index.ts": `export { groups } from "./my-groups.ts";`,
      "resources/my-groups.ts": mine,
    });
    const { out } = await run(root, ["import", store, "--resource", "products"]);
    expect(out).toContain("Already in the project: /categories");
    const read = (file: string) => readFileSync(join(root, file), "utf8");
    expect(read("resources/index.ts")).toBe(
      `export { groups } from "./my-groups.ts";\nexport { products } from "./products.ts";\n`,
    );
    expect(read("resources/my-groups.ts")).toBe(mine);
    expect(readdirSync(join(root, "resources")).sort()).toEqual([
      "index.ts",
      "my-groups.ts",
      "products.actions.ts",
      "products.ts",
    ]);
  });

  it("writes nothing over a file that is there, nor with --dry-run", async () => {
    const root = project({
      "spectarum.config.ts": config(),
      "suites/orders.suite.ts": "// mine",
    });
    const clash = await run(root, ["import", store]);
    expect(clash.code).toBe(1);
    expect(clash.err).toContain("suites/orders.suite.ts is there already");
    const dry = await run(root, ["import", store, "--resource", "/products", "--dry-run"]);
    expect(dry.code).toBe(0);
    expect(dry.out).toContain("+ products");
    expect(dry.out).toContain("Nothing was written");
    expect(existsSync(join(root, "resources"))).toBe(false);
    expect(readFileSync(join(root, "suites/orders.suite.ts"), "utf8")).toBe("// mine");
  });

  it("says what the config lacks: the prefix, and the key records are in", async () => {
    const root = project({ "spectarum.config.ts": config("") });
    const { out } = await run(root, ["import", store, "--resource", "categories"]);
    expect(out).toContain(`add prefix: "/api/v1" to the platform`);
    expect(out).toContain(`add response: { unwrap: "data" } to the platform`);
    expect(readFileSync(join(root, "resources/categories.ts"), "utf8")).toContain(
      `path: "/categories"`,
    );
  });

  it("names fields as the platform re-keys them", async () => {
    const root = project({
      "spectarum.config.ts": config(
        `prefix: "/api/v1", response: { unwrap: "data", keys: "camel" }, requestKeys: "snake"`,
      ),
    });
    await run(root, ["import", store]);
    const products = readFileSync(join(root, "resources/products.ts"), "utf8");
    expect(products).toContain("dependsOn: { categoryId: categories }");
    expect(products).not.toContain("category_id");
  });

  it("follows Django's ways: slashes at the end, a relation by its record's name", async () => {
    const Site = record({ name: { type: "string" } });
    const { read } = await imported(
      document({
        "/sites/": {
          get: answers({ type: "array", items: Site }),
          post: { requestBody: json(Site), ...answers(Site, "201") },
        },
        "/sites/{id}/": { get: answers(Site) },
        "/devices/": {
          get: answers({
            type: "object",
            properties: { count: { type: "integer" }, results: { type: "array", items: Site } },
          }),
          post: {
            // One, or many at once.
            requestBody: json({
              oneOf: [
                {
                  type: "object",
                  properties: { site: { type: "integer" }, label: { type: "string" } },
                  required: ["site"],
                },
                { type: "array", items: {} },
              ],
            }),
            ...answers(Site, "201"),
          },
        },
        "/devices/{id}/": { get: answers(Site), delete: { responses: {} } },
        "/devices/{id}/restart/": { post: { responses: {} } },
      }),
    );
    const devices = read("resources/devices.ts");
    expect(devices).toContain(`path: "/devices/"`);
    expect(devices).toContain("dependsOn: { site: sites }");
    expect(devices).toContain(`table: { items: "results" }`);
    expect(read("resources/devices.actions.ts")).toContain(`endpoint: "POST /:id/restart/"`);
  });

  it("writes each kind of schema as Zod", async () => {
    const { read } = await imported(
      document(
        {
          "/things": { post: { requestBody: json({ $ref: "#/components/schemas/Thing" }) } },
          "/things/{id}": { get: answers({ $ref: "#/components/schemas/Thing" }) },
        },
        {
          components: {
            schemas: {
              Thing: {
                type: "object",
                required: ["email", "tags"],
                properties: {
                  id: { type: "string", format: "uuid", readOnly: true },
                  secret: { type: "string", writeOnly: true },
                  email: { type: "string", format: "email", maxLength: 254 },
                  tags: { type: "array", items: { type: "string" }, minItems: 1 },
                  size: { type: ["integer", "null"], minimum: 1, exclusiveMaximum: 10 },
                  "odd-name": { type: "string", pattern: "^a/b$" },
                  kind: { enum: ["a", "b", null] },
                  level: { type: "integer", enum: [1, 2] },
                  extra: { type: "object", additionalProperties: { type: "number" } },
                  either: { oneOf: [{ type: "string" }, { type: "boolean" }, { type: "null" }] },
                  parent: { $ref: "#/components/schemas/Thing" },
                  shape: {
                    oneOf: [
                      { $ref: "#/components/schemas/Round" },
                      { $ref: "#/components/schemas/Flat" },
                    ],
                    discriminator: { propertyName: "type" },
                  },
                },
              },
              Round: {
                type: "object",
                required: ["type"],
                properties: { type: { const: "round" } },
              },
              Flat: {
                type: "object",
                required: ["type"],
                properties: { type: { enum: ["flat"] } },
              },
            },
          },
        },
      ),
    );
    const [response = "", body = ""] = read("resources/things.ts").split(
      "export const ThingCreate",
    );
    for (const line of [
      "id: zod.uuid().optional(),",
      "email: zod.email().max(254),",
      "tags: zod.array(zod.string()).min(1),",
      "size: zod.int().min(1).lt(10).nullable().optional(),",
      `"odd-name": zod.string().regex(/^a\\/b$/).optional(),`,
      `kind: zod.enum(["a", "b"]).nullable().optional(),`,
      "level: zod.literal([1, 2]).optional(),",
      "extra: zod.record(zod.string(), zod.number()).optional(),",
      "either: zod.union([zod.string(), zod.boolean()]).nullable().optional(),",
      // A schema that holds itself ends somewhere.
      "parent: zod.unknown().optional(),",
      `shape: zod.discriminatedUnion("type", [`,
    ]) {
      expect(response).toContain(line);
    }
    expect(response).not.toContain("secret");
    expect(body).toContain("secret: zod.string().optional(),");
    expect(body).not.toContain("  id:");
    expect(body).toMatch(
      /sample: \(\{ unique \}\) => \(\{ email: `.*unique\("thing"\).*@example\.test` \}\)/,
    );
  });

  it("does not take one record's address for a list, and gives each resource its own name", async () => {
    const User = record({ name: { type: "string" } });
    const { read, out } = await imported(
      document({
        "/user": { get: answers(User), patch: { requestBody: json(User) } },
        "/users": {
          get: answers({ type: "array", items: User }),
          post: { requestBody: json(User) },
        },
        "/admin/users": {
          get: answers({ type: "array", items: User }),
          post: { requestBody: json(User) },
        },
        "/class": {
          get: answers({ type: "array", items: User }),
          post: { requestBody: json(User) },
        },
      }),
    );
    expect(read("resources/index.ts")).toBe(
      `export { users } from "./users.ts";
export { resourceClass } from "./resource-class.ts";
export { adminUsers } from "./admin-users.ts";
`,
    );
    expect(out).toContain("GET /user: only reads");
  });

  it("notes a body it cannot send, and a record two resources need of each other", async () => {
    const one = (field: string) => record({ [field]: { type: "integer" } });
    const crud = (field: string) => ({
      get: answers({ type: "array", items: one(field) }),
      post: { requestBody: json(one(field)) },
    });
    const { out, read, root } = await imported(
      document({
        "/teams": crud("leader_id"),
        "/leaders": crud("team_id"),
        "/uploads": {
          get: answers({ type: "array", items: one("size") }),
          post: {
            requestBody: { content: { "application/x-www-form-urlencoded": { schema: {} } } },
          },
        },
      }),
    );
    expect(out).toContain(
      "! create needs team_id: say where it comes from in `dependsOn: { team_id: … }`",
    );
    expect(out).toContain("! create sends neither JSON nor multipart");
    expect(read("resources/teams.ts")).toContain("dependsOn: { leader_id: leaders }");
    expect((await run(root, ["list"])).code).toBe(0);
  });

  it("reads a document from an address", async () => {
    const server = createServer((request, response) => {
      response.statusCode = request.url === "/private" ? 401 : 200;
      response.end(readFileSync(store));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    onTestFinished(() => void server.close());
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const root = project({ "spectarum.config.ts": config() });
    const refused = await run(root, ["import", `${url}/private`]);
    expect(refused.err).toContain("answers 401. Download it signed in, and give the file.");
    expect((await run(root, ["import", `${url}/openapi.yaml`])).out).toContain("4 resources");
  });

  it("explains a document it cannot use", async () => {
    const cases: [string, string][] = [
      [`{ "swagger": "2.0" }`, "is Swagger 2.0, the format before OpenAPI 3. Convert it first"],
      ["a: [1", "is not JSON or YAML"],
      ["just text", "is not an OpenAPI document"],
      [`{ "info": {} }`, "is not an OpenAPI 3 document"],
      [document({ "/health": { get: {} } }), ""],
    ];
    for (const [text, message] of cases) {
      const { code, err } = await imported(text);
      expect(err).toContain(message);
      expect(code).toBe(1);
    }
    const root = project({ "spectarum.config.ts": config() });
    expect((await run(root, ["import"])).code).toBe(2);
    expect((await run(root, ["import", "nowhere.yaml"])).err).toContain("no such file");
    const none = await run(root, ["import", store, "--resource", "nope"]);
    expect(none.err).toContain("No resource of Spectarum Store is nope");
    expect((await run(project({}), ["import", store])).err).toContain("No config file");
  });

  it("asks which platform when the config has two", async () => {
    const root = project({
      "spectarum.config.ts": `
import { defineConfig } from "@spectarum/core";
export default defineConfig({
  platforms: { admin: { baseUrl: "http://a.test" }, shop: { baseUrl: "http://b.test" } },
});
`,
    });
    const { code, err } = await run(root, ["import", store]);
    expect(code).toBe(2);
    expect(err).toContain("--platform admin or --platform shop");
    await run(root, ["import", store, "--platform", "shop", "--resource", "orders"]);
    expect(readFileSync(join(root, "resources/orders.ts"), "utf8")).toContain(`platform: "shop"`);
  });

  describe("--update", () => {
    const things = (fields: object, more: object = {}) =>
      document({
        "/things": {
          get: answers({ type: "array", items: record(fields) }),
          post: { requestBody: json(record(fields)), ...answers(record(fields), "201") },
        },
        "/things/{id}": { get: answers(record(fields)) },
        ...more,
      });
    const NAME = { name: { type: "string", maxLength: 50 } };
    const write = (root: string, file: string, change: (code: string) => string) =>
      writeFileSync(join(root, file), change(readFileSync(join(root, file), "utf8")));
    const again = async (root: string, text: string, ...args: string[]) => {
      writeFileSync(join(root, "openapi.json"), text);
      return run(root, ["import", "openapi.json", "--update", ...args]);
    };

    it("brings in what the document changed, and keeps what was changed by hand", async () => {
      const { root, read } = await imported(things(NAME));
      write(root, "resources/things.ts", (code) =>
        code.replace(`retrieve: { `, `retrieve: { permission: "things.view", `),
      );
      write(root, "suites/things.suite.ts", (code) =>
        code.replace("crudSuite(things)", "crudSuite(things, { unauthenticated: true })"),
      );
      const { code, out, err } = await again(
        root,
        things(
          { name: { type: "string", maxLength: 80 }, weight: { type: "number" } },
          {
            "/boxes": {
              get: answers({ type: "array", items: record({}) }),
              post: answers(record({})),
            },
          },
        ),
      );
      expect({ code, err }).toEqual({ code: 0, err: "" });
      expect(out).toContain("Test API: 2 resources, 1 new");
      expect(out).toContain("+ boxes /boxes");
      expect(out).toContain("resources/things.ts: updated, with your changes kept");
      expect(out).toMatch(/^ {6}\+ .*weight/m);
      const resource = read("resources/things.ts");
      expect(resource).toContain(`permission: "things.view"`);
      expect(resource).toContain("max(80)");
      expect(resource).not.toContain("max(50)");
      expect(resource).toContain("weight: zod.number()");
      expect(read("suites/things.suite.ts")).toContain("unauthenticated: true");
      expect(read("resources/index.ts").match(/things/g)).toHaveLength(2);

      // A copy: this process read the first folder's index before the new resource was in it.
      const copy = project({});
      for (const name of readdirSync(root).filter((each) => each !== "node_modules")) {
        cpSync(join(root, name), join(copy, name), { recursive: true });
      }
      const twice = await run(copy, ["import", "openapi.json", "--update"]);
      expect(twice.err).toBe("");
      expect(twice.out).toContain("Up to date: things, boxes");
      expect(readFileSync(join(copy, "resources/things.ts"), "utf8")).toBe(resource);
      expect((await run(copy, ["list"])).code).toBe(0);
    });

    it("marks a line both changed, says so, and fails", async () => {
      const { root, read } = await imported(things(NAME));
      write(root, "resources/things.ts", (code) => code.replaceAll("max(50)", "max(40)"));
      const { code, out } = await again(root, things({ name: { type: "string", maxLength: 80 } }));
      expect(code).toBe(1);
      expect(out).toMatch(
        /resources\/things\.ts: \d conflicts? with your changes: look for <<<<<<</,
      );
      const text = read("resources/things.ts");
      expect(text).toContain("<<<<<<< yours");
      expect(text).toContain(">>>>>>> openapi.json");
      // Settled by hand, it is up to date.
      expect((await run(root, ["import", "openapi.json", "--update"])).code).toBe(0);
    });

    it("writes nothing with --dry-run, and shows what would change", async () => {
      const { root, read } = await imported(things(NAME));
      const before = [read("resources/things.ts"), read("spectarum.import.json")];
      const { out } = await again(
        root,
        things({ ...NAME, weight: { type: "number" } }),
        "--dry-run",
      );
      expect(out).toContain("resources/things.ts: updated");
      expect(out).toContain("Nothing was written: --dry-run.");
      expect([read("resources/things.ts"), read("spectarum.import.json")]).toEqual(before);
    });

    it("adds a first action's file, and leaves a deleted file deleted", async () => {
      const { root, read } = await imported(things(NAME));
      rmSync(join(root, "suites/things.suite.ts"));
      writeFileSync(join(root, "suites/index.ts"), "export {};\n");
      const { out } = await again(
        root,
        things(NAME, { "/things/{id}/close": { post: answers(record(NAME)) } }),
      );
      expect(out).toContain("resources/things.actions.ts: new");
      expect(read("resources/things.actions.ts")).toContain(`"close"`);
      expect(existsSync(join(root, "suites/things.suite.ts"))).toBe(false);
    });

    it("leaves alone what import did not write, and what the document has no more", async () => {
      const { root, read } = await imported(things(NAME));
      const mine = `import { defineResource } from "@spectarum/core";
export const boxes = defineResource({ platform: "api", path: "/boxes", create: true });
`;
      writeFileSync(join(root, "resources/boxes.ts"), mine);
      write(root, "resources/index.ts", (code) => `${code}export { boxes } from "./boxes.ts";\n`);
      const before = read("resources/things.ts");
      const { out } = await again(
        root,
        document({
          "/boxes": {
            get: answers({ type: "array", items: record({}) }),
            post: answers(record({})),
          },
        }),
      );
      expect(out).toContain("Not written by import, so left alone: boxes");
      expect(out).toContain("resources/things.ts: not in this document any more");
      expect(read("resources/boxes.ts")).toBe(mine);
      expect(read("resources/things.ts")).toBe(before);
    });

    it("updates one resource, by name, and keeps a file's Windows line ends", async () => {
      const { root, read } = await imported(things(NAME));
      write(root, "resources/things.ts", (code) => code.replaceAll("\n", "\r\n"));
      const next = things({ ...NAME, weight: { type: "number" } });
      expect((await again(root, next, "--resource", "boxes")).code).toBe(1);
      const { out } = await again(root, next, "--resource", "things");
      expect(out).toContain("resources/things.ts: updated\n");
      expect(read("resources/things.ts")).toMatch(/weight: [^\n]*\r\n/);
      expect(read("resources/things.ts")).not.toMatch(/[^\r]\n/);
    });
  });
});
