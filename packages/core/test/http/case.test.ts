import { describe, expect, it } from "vitest";
import { toCamelCase, toSnakeCase, transformKeys } from "../../src/internal.js";

describe("key case", () => {
  it.each([
    ["created_at", "createdAt"],
    ["image_url", "imageUrl"],
    ["page_size", "pageSize"],
    ["_internal", "_internal"],
    ["id", "id"],
    ["already_camelCase", "alreadyCamelCase"],
  ])("camel: %s → %s", (input, output) => {
    expect(toCamelCase(input)).toBe(output);
  });

  it.each([
    ["createdAt", "created_at"],
    ["imageURL", "image_url"],
    ["HTTPServer", "http_server"],
    ["pageSize2", "page_size2"],
    ["id", "id"],
  ])("snake: %s → %s", (input, output) => {
    expect(toSnakeCase(input)).toBe(output);
  });

  it("transforms keys deeply through arrays and leaves values alone", () => {
    const date = new Date(0);
    const input = {
      created_at: date,
      line_items: [{ unit_price: "a_b" }],
      meta: { page_size: 10 },
    };
    expect(transformKeys(input, "camel")).toEqual({
      createdAt: date,
      lineItems: [{ unitPrice: "a_b" }],
      meta: { pageSize: 10 },
    });
    expect((transformKeys(input, "camel") as { createdAt: Date }).createdAt).toBe(date);
    expect(transformKeys(input, "preserve")).toBe(input);
  });
});
