import { describe, expect, it } from "vitest";
import { type ErrorAdapter, errorAdapters, fieldIssues, parseApiError } from "../../src/index.js";
import { fromPointer, kindFromCode, kindFromMessage } from "../../src/internal.js";

const json = { "content-type": "application/json" };
const parse = (status: number, body: unknown, adapter?: ErrorAdapter, headers = json) =>
  parseApiError({ status, headers, body }, adapter);

describe("drf", () => {
  it("reads nested field trees, lists and non_field_errors", () => {
    const report = parse(
      400,
      {
        name: ["This field is required."],
        sku: ["product with this sku already exists."],
        items: [{}, { quantity: ["Ensure this value is greater than or equal to 1."] }],
        non_field_errors: ["The fields order, product must make a unique set."],
      },
      errorAdapters.drf,
    );
    expect(report).toMatchObject({ status: 400, category: "validation", adapter: "drf" });
    expect(report?.fields).toEqual([
      { path: "name", message: "This field is required.", kind: "required" },
      { path: "sku", message: "product with this sku already exists.", kind: "duplicate" },
      {
        path: "items.1.quantity",
        message: "Ensure this value is greater than or equal to 1.",
        kind: "too_small",
        limit: 1,
      },
      { path: "", message: "The fields order, product must make a unique set.", kind: "duplicate" },
    ]);
  });

  it("reads detail responses and {message, code} items", () => {
    expect(parse(404, { detail: "Not found." }, errorAdapters.drf)).toEqual({
      status: 404,
      category: "not_found",
      message: "Not found.",
      fields: [],
      adapter: "drf",
    });
    expect(
      parse(400, { email: [{ message: "Enter a valid email address.", code: "invalid" }] })
        ?.fields[0],
    ).toEqual({
      path: "email",
      message: "Enter a valid email address.",
      code: "invalid",
      kind: "invalid_format",
    });
  });

  it("rejects bodies that are not DRF-shaped", () => {
    expect(
      errorAdapters.drf.parse({ status: 400, headers: {}, body: { count: 1 } }),
    ).toBeUndefined();
    expect(errorAdapters.drf.parse({ status: 400, headers: {}, body: "oops" })).toBeUndefined();
  });
});

describe("problem+json", () => {
  it("reads RFC 9457 bodies with errors[] pointers", () => {
    const report = parse(
      422,
      {
        type: "https://api.test/errors/invalid",
        title: "Invalid input.",
        status: 422,
        errors: [
          { pointer: "/items/0/quantity", code: "min_value", detail: "Must be at least 1." },
          { pointer: "#/name", code: "max_length", detail: "No more than 150 characters." },
        ],
      },
      undefined,
      { "content-type": "application/problem+json" },
    );
    expect(report).toMatchObject({
      category: "validation",
      message: "Invalid input.",
      code: "invalid",
      adapter: "problem+json",
    });
    expect(report?.fields.map(({ path, kind, limit }) => ({ path, kind, limit }))).toEqual([
      { path: "items.0.quantity", kind: "too_small", limit: 1 },
      { path: "name", kind: "too_long", limit: 150 },
    ]);
  });

  it("reads invalid-params and needs a problem shape without the content type", () => {
    const report = parse(400, {
      type: "https://example.net/validation-error",
      title: "Your request parameters didn't validate.",
      status: 400,
      "invalid-params": [{ name: "age", reason: "must be a positive integer" }],
    });
    expect(report?.adapter).toBe("problem+json");
    expect(report?.fields).toEqual([
      { path: "age", message: "must be a positive integer", kind: "invalid_type" },
    ]);
    expect(
      errorAdapters.problem.parse({ status: 400, headers: json, body: { title: "x" } }),
    ).toBeUndefined();
  });

  it("unescapes JSON pointers", () => {
    expect(fromPointer("/a~1b/0/c~0d")).toBe("a/b.0.c~d");
  });
});

describe("generic shapes", () => {
  it("Laravel: { message, errors: { field: [...] } }", () => {
    const report = parse(422, {
      message: "The email field is required. (and 1 more error)",
      errors: {
        email: ["The email field is required."],
        name: ["The name may not be greater than 255 characters."],
      },
    });
    expect(report?.adapter).toBe("generic");
    expect(report?.fields.map(({ path, kind, limit }) => ({ path, kind, limit }))).toEqual([
      { path: "email", kind: "required", limit: undefined },
      { path: "name", kind: "too_long", limit: 255 },
    ]);
  });

  it("Rails: { errors: { field: ['has already been taken'] } }", () => {
    expect(
      fieldIssues(
        parse(422, { errors: { email: ["has already been taken"] } }),
        "email",
        "duplicate",
      ),
    ).toHaveLength(1);
  });

  it("fieldIssues finds a field in either key casing", () => {
    const report = parse(422, { category_id: ["This field is required."] });
    expect(fieldIssues(report, "categoryId", "required")).toHaveLength(1);
    expect(fieldIssues(report, "category_id", "required")).toHaveLength(1);
    expect(fieldIssues(report, "category", "required")).toHaveLength(0);
  });

  it("express-validator and NestJS-style arrays", () => {
    const express = parse(400, {
      errors: [{ type: "field", msg: "Invalid value", path: "email", location: "body" }],
    });
    expect(express?.fields[0]).toMatchObject({ path: "email", kind: "invalid" });

    const zod = parse(400, {
      error: {
        message: "Validation failed",
        details: [{ path: ["items", 0, "sku"], message: "Required", code: "invalid_type" }],
      },
    });
    expect(zod).toMatchObject({ message: "Validation failed" });
    expect(zod?.fields[0]).toMatchObject({ path: "items.0.sku", kind: "invalid_type" });
  });

  it("plain messages and unknown bodies", () => {
    expect(parse(500, "Internal Server Error")).toMatchObject({
      category: "server",
      message: "Internal Server Error",
      adapter: "generic",
    });
    expect(parse(503, null)).toEqual({
      status: 503,
      category: "server",
      fields: [],
      adapter: "none",
    });
    expect(parse(200, { ok: true })).toBeUndefined();
  });
});

describe("classification", () => {
  it.each([
    ["This field may not be blank.", "blank"],
    ["No file was submitted.", "required"],
    ["This field may not be null.", "null"],
    ["Ensure this field has no more than 150 characters.", "too_long"],
    ["Ensure this field has at least 3 characters.", "too_short"],
    ["Ensure this value is less than or equal to 10.", "too_large"],
    ['"pending" is not a valid choice.', "invalid_choice"],
    ["A valid integer is required.", "invalid_type"],
    ['Invalid pk "9" - object does not exist.', "unknown_reference"],
    ["Enter a valid URL.", "invalid_format"],
    ["Something odd happened.", undefined],
  ])("%s → %s", (message, kind) => {
    expect(kindFromMessage(message)).toBe(kind);
  });

  it("normalizes code spellings", () => {
    expect(kindFromCode("maxLength")).toBe("too_long");
    expect(kindFromCode("string_too_long")).toBe("too_long");
    expect(kindFromCode("validation.required")).toBe("required");
    expect(kindFromCode("mystery")).toBeUndefined();
  });

  it.each([
    [401, "unauthenticated"],
    [403, "forbidden"],
    [404, "not_found"],
    [409, "conflict"],
    [429, "rate_limited"],
    [400, "client"],
    [422, "validation"],
  ])("status %i without fields → %s", (status, category) => {
    expect(parse(status, { detail: "x" })?.category).toBe(category);
  });
});

describe("class-validator", () => {
  const nest = (message: unknown) => ({ statusCode: 400, error: "Bad Request", message });

  it("reads NestJS ValidationPipe messages, each starting with its property", () => {
    const report = parse(
      400,
      nest([
        "name must be shorter than or equal to 100 characters",
        "landmark must be longer than or equal to 1 characters",
        "code must be longer than or equal to 3 characters",
        "totalCapacity must not be greater than 10000",
        "totalCapacity must not be less than 0",
        "status must be one of the following values: active, inactive",
        "email must be an email",
        "each value in features must be one of the following values: a, b",
        "All features's elements must be unique",
        "address.city should not be empty",
        "property nickname should not exist",
      ]),
      errorAdapters.classValidator,
    );
    expect(report).toMatchObject({ category: "validation", code: "Bad Request" });
    expect(report?.fields.map((f) => [f.path, f.kind, f.limit])).toEqual([
      ["name", "too_long", 100],
      ["landmark", "blank", undefined],
      ["code", "too_short", 3],
      ["totalCapacity", "too_large", 10000],
      ["totalCapacity", "too_small", 0],
      ["status", "invalid_choice", undefined],
      ["email", "invalid_format", undefined],
      ["features", "invalid_choice", undefined],
      ["features", "duplicate", undefined],
      ["address.city", "blank", undefined],
      ["nickname", "invalid", undefined],
      // A missing field fails its type, format or choice rule: that counts as "required" too.
      ["status", "required", undefined],
      ["email", "required", undefined],
      ["features", "required", undefined],
    ]);
    expect(report?.fields.every((f) => f.code === undefined)).toBe(true);
  });

  it("reads a single message, and is the auto adapter's pick for this shape", () => {
    expect(parse(409, nest("Email is already in use"))).toMatchObject({
      category: "conflict",
      message: "Email is already in use",
      adapter: "class-validator",
    });
    expect(parse(400, nest(["name should not be null or undefined"]))?.fields).toEqual([
      { path: "name", message: "name should not be null or undefined", kind: "required" },
    ]);
    expect(parse(400, { message: "Something" }, errorAdapters.classValidator)?.adapter).toBe(
      "none",
    );
  });

  it("leaves a message with field errors beside it to the adapter that reads them", () => {
    const body = {
      statusCode: 422,
      message: "Validation failed",
      errors: { email: ["The email has already been taken."] },
    };
    expect(parse(422, body, errorAdapters.classValidator)?.adapter).toBe("none");
    expect(parse(422, body)?.fields.map((f) => [f.path, f.kind])).toEqual([["email", "duplicate"]]);
  });
});
