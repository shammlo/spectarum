import { describe, expect, it } from "vitest";
import {
  createAssert,
  type HttpResponse,
  parseApiError,
  REDACTED,
  Redactor,
  Secret,
  SpectarumAssertionError,
  toCurl,
} from "../../src/index.js";

function response(status: number, raw: unknown, body: unknown = raw): HttpResponse {
  return {
    request: {
      method: "POST",
      url: "https://api.test/v1/products",
      headers: {
        accept: "application/json",
        authorization: REDACTED,
        "content-type": "application/json",
      },
      body: JSON.stringify({ name: "it's" }),
    },
    status,
    ok: status >= 200 && status < 300,
    headers: { "content-type": "application/json" },
    body,
    raw,
    bytes: new TextEncoder().encode(JSON.stringify(raw) ?? ""),
    error: parseApiError({ status, headers: { "content-type": "application/json" }, body: raw }),
    durationMs: 12,
    responseMs: 10,
  };
}

const failure = (run: () => void): SpectarumAssertionError => {
  try {
    run();
  } catch (error) {
    if (error instanceof SpectarumAssertionError) return error;
    throw error;
  }
  throw new Error("expected the assertion to fail");
};

describe("assert.status", () => {
  it("passes on an expected status and explains a wrong one", () => {
    const assert = createAssert({ title: "Products › create › creates a valid record" });
    assert.status(response(201, { id: 1 }), [200, 201]);

    const error = failure(() =>
      assert.status(response(422, { name: ["This field is required."] }), 201),
    );
    expect(error.message).toBe(
      [
        "Products › create › creates a valid record",
        "",
        "  Expected 201 Created, got 422 Unprocessable Content.",
        "",
        "  The API reported:",
        '  - name: required ("This field is required.")',
        "",
        "  POST https://api.test/v1/products  →  422 Unprocessable Content  (12 ms)",
        `  Request:  {"name":"it's"}`,
        `  Response: {"name":["This field is required."]}`,
        "",
        "  Reproduce:",
        "  curl -X POST 'https://api.test/v1/products' \\",
        "    -H 'accept: application/json' \\",
        "    -H 'authorization: [redacted]' \\",
        "    -H 'content-type: application/json' \\",
        `    --data-raw '{"name":"it'\\''s"}'`,
      ].join("\n"),
    );
  });
});

describe("assert.fieldError", () => {
  const invalid = response(422, { name: ["Ensure this field has no more than 150 characters."] });

  it("passes when the API reports that kind on that field", () => {
    createAssert().fieldError(invalid, "name", "too_long");
    createAssert().fieldError(invalid, "name", undefined, { status: 422, message: /no more than/ });
  });

  it("says when the API accepted the invalid payload", () => {
    const error = failure(() =>
      createAssert().fieldError(response(201, { id: 9 }), "name", "too_long"),
    );
    expect(error.message).toMatch(
      /^Expected 4xx with a "too_long" error on "name", got 201 Created\.\n\n {2}The API accepted an invalid payload\./,
    );
  });

  it("lists what the API reported when the field or kind differs", () => {
    const error = failure(() => createAssert().fieldError(invalid, "name", "required"));
    expect(error.message).toMatch(
      /Expected a "required" error on "name", but the API reported:\n\n {2}- name: too_long \("Ensure this field has no more than 150 characters\."\)/,
    );
    expect(failure(() => createAssert().fieldError(response(400, null), "sku")).message).toMatch(
      /but the API reported no field errors\./,
    );
  });
});

describe("equal, matches and body", () => {
  it("compares deeply, exactly, and lists every difference", () => {
    const assert = createAssert();
    assert.equal({ price: 10.5 }, { price: 10.5 });
    assert.matches({ id: 1, name: "Lamp" }, { name: "Lamp" });
    expect(failure(() => assert.equal({ price: "10.50" }, { price: 10.5 })).message).toBe(
      'Values are not equal:\n\n  - price: expected 10.5, got "10.50"',
    );
    expect(failure(() => assert.equal({ a: 1, b: 2 }, { a: 1 })).message).toBe(
      "Values are not equal:\n\n  - b: unexpected (got 2)",
    );
    expect(
      failure(() => assert.body(response(200, { name: "Lamp" }), { name: "Desk" })).message,
    ).toMatch(
      /^Response body does not match:\n\n {2}- name: expected "Desk", got "Lamp"\n\n {2}POST https/,
    );
  });

  it("ok() fails with the given message", () => {
    expect(() => createAssert().ok(false, "stock should drop")).toThrow("stock should drop");
  });
});

describe("soft assertions", () => {
  it("collect failures and throw them together under one title", () => {
    const assert = createAssert({ title: "Orders › pay" });
    assert.soft.equal(1, 2);
    assert.soft.ok(true, "never shown");
    assert.soft.ok(false, "status should be paid");
    const error = failure(() => assert.flush());
    expect(error.failures).toHaveLength(2);
    expect(error.message).toBe(
      [
        "Orders › pay",
        "",
        "  2 assertions failed:",
        "",
        "  1) Values are not equal:",
        "",
        "       - value: expected 2, got 1",
        "",
        "  2) status should be paid",
      ].join("\n"),
    );
    assert.flush(); // nothing left
  });
});

describe("redaction", () => {
  it("masks secrets that appear in responses", () => {
    const token = new Secret("tok-very-secret-123");
    const assert = createAssert({ redactor: new Redactor().add(token) });
    const error = failure(() =>
      assert.status(response(500, { echo: "tok-very-secret-123", token: "abc12345" }), 200),
    );
    expect(error.message).not.toContain("tok-very-secret-123");
    expect(error.message).not.toContain("abc12345");
  });

  it("toCurl marks form bodies instead of inlining them", () => {
    const curl = toCurl({
      method: "POST",
      url: "https://x.test/a",
      headers: {},
      body: "[multipart form data]",
    });
    expect(curl).toBe("curl -X POST 'https://x.test/a' \\\n  # body: [multipart form data]");
  });
});

describe("createAssert({ lenient })", () => {
  it("compares as the config says unless a call says otherwise", () => {
    const tokens = createAssert({ lenient: { case: true } });
    expect(() => tokens.matches({ price: "10.50" }, { price: 10.5 })).toThrow(/price/);
    tokens.matches({ status: "DRAFT" }, { status: "draft" });
    tokens.matches({ price: "10.50" }, { price: 10.5 }, undefined, { lenient: true });
    expect(() =>
      tokens.matches({ status: "DRAFT" }, { status: "draft" }, undefined, { lenient: false }),
    ).toThrow(/status/);
  });
});
