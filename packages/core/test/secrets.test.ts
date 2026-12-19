import { inspect } from "node:util";
import { describe, expect, it } from "vitest";
import { isSensitiveKey, REDACTED, Redactor, reveal, Secret } from "../src/index.js";

describe("Secret", () => {
  const secret = new Secret("s3cr3t-value", "ADMIN_PASSWORD");

  it("never prints its value", () => {
    expect(String(secret)).toBe(REDACTED);
    expect(`${secret}`).toBe(REDACTED);
    expect(JSON.stringify({ password: secret })).toBe(`{"password":"${REDACTED}"}`);
    expect(inspect(secret)).toBe("Secret(ADMIN_PASSWORD)");
    expect(inspect({ nested: secret })).not.toContain("s3cr3t");
  });

  it("reveals only on request", () => {
    expect(secret.reveal()).toBe("s3cr3t-value");
    expect(reveal(secret)).toBe("s3cr3t-value");
    expect(reveal("plain")).toBe("plain");
  });

  it("keeps the value out of own enumerable properties", () => {
    expect(Object.values(secret)).not.toContain("s3cr3t-value");
  });
});

describe("isSensitiveKey", () => {
  it("finds a sensitive word in any case style", () => {
    for (const name of [
      "authorization",
      "Proxy-Authorization",
      "set-cookie",
      "password",
      "new_password",
      "currentPassword",
      "password_confirmation",
      "PASSWORD",
      "x-auth-token",
      "refresh_token",
      "idToken",
      "client_secret",
      "X-API-KEY",
      "apiKey",
      "api_key",
      "apikey",
      "userAPIKey",
      "private-key",
      "otp",
      "pin",
      "session_id",
      "credentials",
    ]) {
      expect(isSensitiveKey(name), name).toBe(true);
    }
  });

  it("leaves names that only contain the letters", () => {
    for (const name of [
      "name",
      "tokenizer",
      "footprint",
      "spinner",
      "keyboard",
      "key",
      "passenger",
    ]) {
      expect(isSensitiveKey(name), name).toBe(false);
    }
  });
});

describe("Redactor", () => {
  it("masks a JWT login's refresh token, and leaves flags under sensitive names readable", () => {
    const redactor = new Redactor();
    expect(
      JSON.parse(redactor.redactBody('{"access":"a.b.c","refresh":"d.e.f","jwt":"g.h.i"}')),
    ).toEqual({ access: "a.b.c", refresh: REDACTED, jwt: REDACTED });
    expect(
      redactor.redactDeep({ otp_enabled: false, password_reset: null, pin: 1234, token: "t0ken" }),
    ).toEqual({ otp_enabled: false, password_reset: null, pin: REDACTED, token: REDACTED });
  });

  it("masks secrets in free text, including encoded forms", () => {
    const redactor = new Redactor().add(new Secret("p@ss word")).add("tok_123456");
    const basic = btoa("p@ss word");

    expect(redactor.redact("curl -H 'Authorization: Bearer tok_123456'")).toBe(
      `curl -H 'Authorization: Bearer ${REDACTED}'`,
    );
    expect(redactor.redact("password=p%40ss%20word")).toBe(`password=${REDACTED}`);
    expect(redactor.redact(`Basic ${basic}`)).toBe(`Basic ${REDACTED}`);
  });

  it("masks the longest match first", () => {
    const redactor = new Redactor().add("abcd").add("abcdefgh");
    expect(redactor.redact("x abcdefgh y")).toBe(`x ${REDACTED} y`);
  });

  it("ignores values too short to mask safely", () => {
    const redactor = new Redactor().add("1").add("ok");
    expect(redactor.size).toBe(0);
    expect(redactor.redact("status 1 ok")).toBe("status 1 ok");
  });

  it("deep-redacts structures by value, by Secret instance and by sensitive key", () => {
    const redactor = new Redactor().add("tok_123456");
    const input = {
      headers: { Authorization: "Bearer anything", "content-type": "application/json" },
      body: { email: "a@b.c", password: "short", note: "uses tok_123456", apiKey: null },
      list: [new Secret("x-value"), "tok_123456"],
    };

    expect(redactor.redactDeep(input)).toEqual({
      headers: { Authorization: REDACTED, "content-type": "application/json" },
      body: { email: "a@b.c", password: REDACTED, note: `uses ${REDACTED}`, apiKey: null },
      list: [REDACTED, REDACTED],
    });
    expect(input.headers.Authorization).toBe("Bearer anything");
  });

  it("masks a serialized body by field name and by value", () => {
    const redactor = new Redactor().add("tok_123456");
    expect(redactor.redactBody('{"otp":"123456","note":"tok_123456"}')).toBe(
      `{"otp":"${REDACTED}","note":"${REDACTED}"}`,
    );
    expect(redactor.redactBody('[{"name":"Ada"}]')).toBe('[{"name":"Ada"}]');
    expect(redactor.redactBody("grant_type=password&password=hunter2&client%5Fsecret=s3")).toBe(
      `grant_type=password&password=${REDACTED}&client%5Fsecret=${REDACTED}`,
    );
    expect(redactor.redactBody("Bearer tok_123456 expired")).toBe(`Bearer ${REDACTED} expired`);
    expect(redactor.redactBody("{not json")).toBe("{not json");
  });

  it("keeps the rest of a JSON body as it was sent", () => {
    const redactor = new Redactor().add('pa"ss\\word');
    const body = `{
  "id": 12345678901234567891, "price": 1.50, "at": 1e3,
  "password": "x", "token": {"a": [1, {"b": "c"}]}, "pin": -0.5,
  "otp_enabled": false, "refresh": null, "password_errors": ["Too short."],
  "note": "pa\\"ss\\\\word", "esc": "q\\"}", "list": [ {"secret": 7}, "pa\\"ss\\\\word" ]
}`;
    expect(redactor.redactBody(body)).toBe(`{
  "id": 12345678901234567891, "price": 1.50, "at": 1e3,
  "password": "${REDACTED}", "token": "${REDACTED}", "pin": "${REDACTED}",
  "otp_enabled": false, "refresh": null, "password_errors": ["Too short."],
  "note": "${REDACTED}", "esc": "q\\"}", "list": [ {"secret": "${REDACTED}"}, "${REDACTED}" ]
}`);
    // Masked by key exactly as `redactDeep` masks the parsed body.
    expect(JSON.parse(redactor.redactBody(body))).toEqual(redactor.redactDeep(JSON.parse(body)));
  });

  it("keeps the validation errors listed under a sensitive field", () => {
    const redactor = new Redactor().add("hunter2!");
    expect(
      redactor.redactDeep({ password: ["Too short.", "Must not be hunter2!"], token: { a: 1 } }),
    ).toEqual({ password: ["Too short.", `Must not be ${REDACTED}`], token: REDACTED });
  });

  it("masks the fields of a change-password body and custom token headers", () => {
    const input = {
      headers: { "x-auth-token": "abcd1234", "x-request-id": "r-1" },
      body: { current_password: "Old-pass1", newPassword: "N3w-pass!", otp: "123456", name: "Ada" },
    };
    expect(new Redactor().redactDeep(input)).toEqual({
      headers: { "x-auth-token": REDACTED, "x-request-id": "r-1" },
      body: { current_password: REDACTED, newPassword: REDACTED, otp: REDACTED, name: "Ada" },
    });
  });

  it("handles cycles and leaves class instances alone", () => {
    const date = new Date(0);
    const node: Record<string, unknown> = { date };
    node.self = node;
    const copy = new Redactor().redactDeep(node);
    expect(copy.self).toBe(copy);
    expect(copy.date).toBe(date);
  });
});
