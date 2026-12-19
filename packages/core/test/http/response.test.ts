import { describe, expect, it } from "vitest";
import { buildUrl, parseBody, shapeBody } from "../../src/internal.js";

const res = (body: string, type?: string) => ({
  status: 200,
  headers: type ? { "content-type": type } : {},
  body,
});

describe("parseBody", () => {
  it("parses JSON by content type, including +json types", () => {
    expect(parseBody(res('{"a":1}', "application/json; charset=utf-8"))).toEqual({ a: 1 });
    expect(parseBody(res('{"a":1}', "application/problem+json"))).toEqual({ a: 1 });
  });

  it("returns null for an empty body and text for non-JSON", () => {
    expect(parseBody(res("", "application/json"))).toBeNull();
    expect(parseBody(res("hello", "text/plain"))).toBe("hello");
  });

  it("sniffs JSON when no content type is sent", () => {
    expect(parseBody(res("[1,2]"))).toEqual([1, 2]);
    expect(parseBody(res("{not json"))).toBe("{not json");
  });

  it("fails loudly when declared JSON is invalid", () => {
    expect(() => parseBody(res("{oops", "application/json"))).toThrow(/not valid JSON/);
  });
});

describe("shapeBody", () => {
  const raw = { data: { unit_price: 1 }, meta: { total: 1 } };

  it("unwraps 2xx bodies by key and re-keys the result", () => {
    expect(shapeBody(raw, 200, { unwrap: "data", keys: "camel" })).toEqual({ unitPrice: 1 });
  });

  it("never unwraps error bodies", () => {
    expect(shapeBody(raw, 400, { unwrap: "data" })).toBe(raw);
  });

  it("unwraps by a dotted path, and keeps a body that lacks any step of it", () => {
    const twice = { data: { data: { id: 4 } }, meta: {} };
    expect(shapeBody(twice, 200, { unwrap: "data.data" })).toEqual({ id: 4 });
    expect(shapeBody({ data: { other: 1 } }, 200, { unwrap: "data.data" })).toEqual({
      data: { other: 1 },
    });
    expect(shapeBody({ data: [1, 2] }, 200, { unwrap: "data.data" })).toEqual({ data: [1, 2] });
  });

  it("prefers a key holding a dot over the path it spells", () => {
    expect(shapeBody({ "data.data": 1, data: { data: 2 } }, 200, { unwrap: "data.data" })).toBe(1);
  });

  it("keeps bodies without the key and supports unwrap functions", () => {
    expect(shapeBody({ other: 1 }, 200, { unwrap: "data" })).toEqual({ other: 1 });
    expect(shapeBody(raw, 200, { unwrap: (b) => (b as typeof raw).meta })).toEqual({ total: 1 });
  });
});

describe("buildUrl", () => {
  it("joins base, prefix and path and encodes the query", () => {
    expect(
      buildUrl("https://api.test", "/api/v1", "/products", {
        search: "a b&c",
        status: ["draft", "published"],
        page: 2,
        skip: undefined,
        none: null,
      }),
    ).toBe("https://api.test/api/v1/products?search=a+b%26c&status=draft&status=published&page=2");
  });

  it("requires a leading slash", () => {
    expect(() => buildUrl("https://api.test", "", "products")).toThrow(/must start with "\/"/);
  });
});
