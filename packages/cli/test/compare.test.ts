import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { demoApi } from "./demo-api.js";
import { examples, project, run } from "./helpers.js";

const store = fileURLToPath(new URL("./fixtures/store.yaml", import.meta.url));
const qa = `${examples}demo-qa`;
const api = demoApi();

/** The demo API's categories, as a document says they are. */
const document = (category: object, more: object = {}, paths: object = {}) =>
  JSON.stringify({
    openapi: "3.0.3",
    info: { title: "Shop" },
    servers: [{ url: "http://shop.test/api/v1" }],
    paths: {
      "/categories": {
        get: { responses: { "200": body({ type: "array", items: category }) } },
        post: { responses: { "201": body(category) } },
      },
      "/categories/{id}": { get: { responses: { "200": body(category), ...more } } },
      ...paths,
    },
  });
const body = (data: object) => ({
  content: { "application/json": { schema: { properties: { data }, additionalProperties: true } } },
});
const CATEGORY = {
  type: "object",
  required: ["id", "name"],
  properties: {
    id: { type: "integer" },
    name: { type: "string" },
    description: { type: "string", nullable: true },
    image_url: { type: "string", nullable: true },
    created_at: { type: "string", format: "date-time" },
    updated_at: { type: "string", format: "date-time" },
  },
};
const change = (properties: object, own: object = {}) => ({
  ...CATEGORY,
  ...own,
  properties: { ...CATEGORY.properties, ...properties },
});

/** Compares the demo API, signed in as the QA project is, with a document. */
async function compare(text: string, ...args: string[]) {
  const root = project({ "openapi.json": text });
  return run(qa, ["compare", `${root}/openapi.json`, "--platform", "admin", ...args], api.env);
}

describe("spectarum compare", () => {
  it("reads what the document describes, signed in, and writes nothing", async () => {
    api.requests.length = 0;
    const { code, out, err } = await run(
      qa,
      ["compare", store, "--platform", "admin", "--ignore", "/auth/*"],
      api.env,
    );
    expect(err).toBe("");
    expect(code).toBe(0);
    expect(out).toContain(`✓ GET /categories/{id}
    ! not in the document: data.image_url, data.updated_at
`);
    expect(out).toContain(
      "- GET /orders/{id}/notes/{note_id}  not compared: needs a value for {note_id}: ",
    );
    expect(out).toContain("Spectarum Store: 7 requests compared, none differs, ");
    expect(out).toContain(
      "1 could not be sent, 13 writes never sent, 1 deprecated left out, 1 ignored",
    );
    expect(api.requests).toContain("GET /api/v1/categories/1");
    expect(api.requests.filter((request) => !request.startsWith("GET "))).toEqual([
      "POST /api/v1/auth/login",
    ]);
  });

  it("passes an API its document describes in full", async () => {
    const { code, out } = await compare(document(CATEGORY));
    expect(out).toBe(`✓ GET /categories
✓ GET /categories/{id}

Shop: 2 requests compared, none differs
1 write never sent`);
    expect(code).toBe(0);
  });

  it("names each field that differs once, without quoting a value", async () => {
    const wrong = change(
      {
        id: { type: "string" },
        name: { type: "string", format: "uuid" },
        updated_at: undefined,
        created_at: { type: "string", writeOnly: true },
      },
      { required: ["id", "name", "slug"] },
    );
    const { code, out } = await compare(document(wrong));
    expect(code).toBe(1);
    expect(out).toContain(`✗ GET /categories
    ✗ data[].slug is missing; the document requires it
    ✗ data[].id is an integer; the document says text
    ✗ data[].name is text of another form; the document says a uuid
    ✗ data[].created_at is sent back; the document says it is only written
    ! not in the document: data[].updated_at
`);
    expect(out).toContain("Shop: 2 of 2 requests compared differ, 2 fields not in the document");
  });

  it("fails for unmentioned fields with --strict, or when the document allows no others", async () => {
    const { updated_at: _, ...properties } = CATEGORY.properties;
    const less = { ...CATEGORY, properties };
    expect((await compare(document(less))).code).toBe(0);
    const strict = await compare(document(less), "--strict");
    expect(strict.code).toBe(1);
    expect(strict.out).toContain("✗ data.updated_at is not in the document");
    const closed = await compare(document({ ...less, additionalProperties: false }));
    expect(closed.code).toBe(1);
    expect(closed.out).toContain("which allows no other fields");
  });

  it("reads allOf, oneOf, enums and 3.1's lists of types", async () => {
    const { id, ...rest } = CATEGORY.properties;
    const parts = {
      allOf: [
        { type: "object", properties: { id } },
        {
          oneOf: [
            { type: "object", properties: { kind: { type: "integer" } }, required: ["kind"] },
            { type: "object", properties: rest },
          ],
        },
      ],
    };
    expect((await compare(document(parts))).out).toContain("none differs\n");
    const nullable = change({ description: { type: ["string", "null"] } });
    expect((await compare(document(nullable))).code).toBe(0);
    const { out } = await compare(document(change({ id: { type: "integer", enum: [1] } })));
    expect(out).toMatch(/data\[\]\.id is \d+; the document has only 1/);
    const never = await compare(document(change({ image_url: { type: "string" } })));
    expect(never.out).toContain("data[].image_url is null; the document says text");
  });

  it("compares the status, and says which request it could not send", async () => {
    const paths = {
      "/nowhere": { get: { responses: { "200": body({}) } } },
      "/nowhere/{id}": { get: { responses: { "200": body({}) } } },
      "/reports": {
        get: {
          parameters: [{ name: "year", in: "query", required: true, schema: { type: "integer" } }],
          responses: {},
        },
      },
      "/products/{id}": {
        get: {
          parameters: [{ name: "id", in: "path", required: true, example: 999999 }],
          responses: { "200": body({}), "4XX": { description: "None" } },
        },
      },
    };
    const { code, out } = await compare(document(CATEGORY, {}, paths));
    expect(code).toBe(1);
    expect(out).toContain("✗ GET /nowhere\n    ✗ answers 404; the document has 200\n");
    expect(out).toContain("{id}: its list answers 404");
    expect(out).toContain("- GET /reports  not compared: needs ?year=…");
    expect(out).toContain("✓ GET /products/{id}");
  });

  it("prints JSON", async () => {
    const { out } = await compare(document(change({ id: { type: "string" } })), "--json");
    expect(JSON.parse(out)).toMatchObject({
      ok: false,
      compared: 2,
      requests: [
        { path: "/categories", status: 200, differences: [{ at: "data[].id", extra: false }] },
        { path: "/categories/{id}", status: 200 },
      ],
    });
  });

  it("fails when nothing could be compared, or the sign-in is refused", async () => {
    const none = await compare(document(CATEGORY), "--ignore", "/categories*");
    expect(none.code).toBe(1);
    expect(none.err).toContain("Nothing was compared");
    const refused = await run(qa, ["compare", store, "--platform", "admin"], {
      ...api.env,
      ADMIN_PASSWORD: "wrong-sekret",
    });
    expect(refused.code).toBe(1);
    expect(refused.err).toContain("The sign-in failed: ");
    expect(refused.err).not.toContain("wrong-sekret");
  });
});
