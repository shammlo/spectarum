import { Redactor, Secret, type TransportRequest } from "@spectarum/core";
import { describe, expect, it } from "vitest";
import { requestHar, requestLog, requestLogProblem } from "../src/request-log.js";

const json = { "content-type": "application/json" };
const post = (url: string, body: string, headers = {}): TransportRequest => ({
  method: "POST",
  url,
  headers: { ...json, ...headers },
  body,
  timeoutMs: 5000,
});

describe("requestLog", () => {
  it("lists each request and its answer, masked by value and by field name", () => {
    const redactor = new Redactor().add(new Secret("adm1n-Pa55!"));
    const log = requestLog(
      [
        {
          request: post(
            "http://api.test/v1/auth/login",
            JSON.stringify({ email: "a@b.c", password: "adm1n-Pa55!" }),
          ),
          response: { status: 200, headers: json, body: '{"access_token":"tok-9f8e7d6c"}' },
          durationMs: 31,
        },
        {
          request: post(
            "http://api.test/v1/staff/5/change-password",
            '{"new_password":"N3w-pass-123"}',
            { authorization: "Bearer tok-9f8e7d6c" },
          ),
          response: { status: 204, headers: {}, body: "" },
          durationMs: 4,
        },
      ],
      redactor,
    );
    expect(log).toBe(
      [
        "1. POST http://api.test/v1/auth/login → 200 (31 ms)",
        "   Headers:  content-type: application/json",
        '   Request:  {"email":"a@b.c","password":"[redacted]"}',
        '   Response: {"access_token":"[redacted]"}',
        "",
        "2. POST http://api.test/v1/staff/5/change-password → 204 (4 ms)",
        "   Headers:  content-type: application/json, authorization: [redacted]",
        '   Request:  {"new_password":"[redacted]"}',
        "   Response: (empty)",
      ].join("\n"),
    );
    for (const secret of ["adm1n-Pa55!", "tok-9f8e7d6c", "N3w-pass-123"]) {
      expect(log).not.toContain(secret);
    }
  });

  it("describes downloads and failures instead of quoting them, and clips long bodies", () => {
    const redactor = new Redactor().add("tok-9f8e7d6c");
    const get: TransportRequest = {
      method: "GET",
      url: "http://api.test/v1/files/1",
      headers: {},
      timeoutMs: 5000,
    };
    const log = requestLog(
      [
        {
          request: get,
          response: {
            status: 200,
            headers: { "content-type": "image/png" },
            body: "�PNG",
            bytes: new Uint8Array(67),
          },
          durationMs: 2,
        },
        { request: get, error: new Error("connect ECONNREFUSED tok-9f8e7d6c"), durationMs: 1 },
        {
          request: get,
          response: {
            status: 200,
            headers: { "content-type": "text/plain" },
            body: "x".repeat(2500),
          },
          durationMs: 1,
        },
      ],
      redactor,
    );
    expect(log).toContain("   Response: [67 bytes, image/png]");
    expect(log).toContain("→ failed: connect ECONNREFUSED [redacted] (1 ms)");
    expect(log).toContain(`   Response: ${"x".repeat(2000)}… (2500 characters)`);
  });

  it("clips bodies at maxBody", () => {
    const get: TransportRequest = {
      method: "GET",
      url: "http://api.test/a",
      headers: {},
      timeoutMs: 1,
    };
    const exchange = {
      request: get,
      response: { status: 200, headers: { "content-type": "text/plain" }, body: "y".repeat(50) },
      durationMs: 1,
    };
    expect(requestLog([exchange], new Redactor(), 10)).toContain(
      `   Response: ${"y".repeat(10)}… (50 characters)`,
    );
    expect(requestLog([exchange], new Redactor(), 100)).toContain(
      `   Response: ${"y".repeat(50)}\n`.trim(),
    );
  });

  it("checks requestLog options", () => {
    expect(requestLogProblem(undefined)).toBeUndefined();
    expect(requestLogProblem({ maxBody: 5000, har: true })).toBeUndefined();
    expect(requestLogProblem({ maxBody: 0 })).toBe(
      "requestLog.maxBody: must be a whole number above 0",
    );
    expect(requestLogProblem({ maxBody: 1.5 })).toMatch(/maxBody/);
    expect(requestLogProblem({ har: "yes" })).toBe("requestLog.har: must be true or false");
    expect(requestLogProblem({ size: 1 })).toBe(
      "requestLog.size: unknown option (expected maxBody or har)",
    );
    expect(requestLogProblem(true)).toMatch(/must be an object/);
  });

  it("exports the same requests as a masked HAR", () => {
    const redactor = new Redactor().add(new Secret("adm1n-Pa55!")).add("tok-9f8e7d6c");
    const har = requestHar(
      [
        {
          request: post(
            "http://api.test/v1/auth/login?api_key=tok-9f8e7d6c&lang=en",
            JSON.stringify({ email: "a@b.c", password: "adm1n-Pa55!" }),
            { authorization: "Basic tok-9f8e7d6c" },
          ),
          response: {
            status: 200,
            headers: {
              ...json,
              "set-cookie": "sid=s3ss10n; HttpOnly",
              "x-session-token": "tok-9f8e7d6c",
            },
            body: '{"access_token":"tok-9f8e7d6c","name":"Ann"}',
            cookies: ["sid=s3ss10n; HttpOnly"],
          },
          durationMs: 31,
        },
        {
          request: { method: "GET", url: "http://api.test/v1/x", headers: {}, timeoutMs: 1 },
          error: new Error("connect ECONNREFUSED"),
          durationMs: 2,
        },
      ],
      redactor,
      2000,
      new Date("2026-01-01T00:00:00.033Z"),
    );
    for (const secret of ["adm1n-Pa55!", "tok-9f8e7d6c", "s3ss10n"])
      expect(har).not.toContain(secret);
    const { log } = JSON.parse(har);
    expect(log.version).toBe("1.2");
    const [login, failed] = log.entries;
    expect(login.startedDateTime).toBe("2026-01-01T00:00:00.000Z");
    expect(login.time).toBe(31);
    expect(login.request.queryString).toEqual([
      { name: "api_key", value: "[redacted]" },
      { name: "lang", value: "en" },
    ]);
    expect(login.request.headers).toContainEqual({ name: "authorization", value: "[redacted]" });
    expect(JSON.parse(login.request.postData.text)).toEqual({
      email: "a@b.c",
      password: "[redacted]",
    });
    expect(login.response.status).toBe(200);
    expect(login.response.cookies).toEqual([]);
    expect(login.response.headers.map((h: { name: string }) => h.name)).not.toContain("set-cookie");
    expect(JSON.parse(login.response.content.text)).toEqual({
      access_token: "[redacted]",
      name: "Ann",
    });
    expect(failed.startedDateTime).toBe("2026-01-01T00:00:00.031Z");
    expect(failed.response).toMatchObject({ status: 0, statusText: "connect ECONNREFUSED" });
  });
});
