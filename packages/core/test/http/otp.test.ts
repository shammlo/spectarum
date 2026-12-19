import { describe, expect, it } from "vitest";
import {
  AuthError,
  auth,
  HttpClient,
  type ResolvedPlatform,
  Secret,
  type Transport,
  type TransportRequest,
} from "../../src/index.js";

const platform: ResolvedPlatform = {
  name: "app",
  baseUrl: "https://app.test",
  prefix: "",
  headers: {},
  timeoutMs: 1000,
};

const json = (status: number, body: unknown) => ({
  status,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

/** An app that texts a code (shown in a dev-only field), and trades the latest for a token. */
function app() {
  const calls: TransportRequest[] = [];
  let code = "";
  let issued = 0;
  const transport: Transport = {
    async send(request) {
      calls.push(request);
      const body = JSON.parse(String(request.body ?? "{}"));
      if (request.url.endsWith("/otp/send")) {
        code = String(100000 + calls.length);
        return json(200, { sent: true, devCode: code });
      }
      if (request.url.endsWith("/otp/verify")) {
        if (body.phone !== "7501234567" || body.otp !== code) return json(400, { message: "bad" });
        issued += 1;
        return json(200, { data: { accessToken: `tok-${issued}` } });
      }
      return request.headers.authorization === `Bearer tok-${issued}`
        ? json(200, { ok: true })
        : json(401, {});
    },
  };
  return { transport, calls };
}

const phone = { phone: "7501234567" };

describe("auth.otp", () => {
  it("asks for a code, reads it from the answer, and trades it for a token, once", async () => {
    const api = app();
    const client = new HttpClient({
      platform,
      transport: api.transport,
      auth: auth.otp({
        send: { path: "/otp/send", body: phone },
        code: ({ body }) => (body as { devCode: string }).devCode,
        verify: { path: "/otp/verify", body: phone, codeField: "otp" },
      }),
    });
    expect((await client.get("/me")).status).toBe(200);
    expect((await client.get("/me")).status).toBe(200);
    expect(api.calls.map((c) => new URL(c.url).pathname)).toEqual([
      "/otp/send",
      "/otp/verify",
      "/me",
      "/me",
    ]);
  });

  it("takes a fixed code, keeps it out of errors, and says which step failed", async () => {
    const api = app();
    const client = new HttpClient({
      platform,
      transport: api.transport,
      auth: auth.otp({
        send: { path: "/otp/send", body: phone },
        code: new Secret("000000"),
        verify: { path: "/otp/verify", body: phone, codeField: "otp" },
      }),
    });
    const error = await client.get("/me").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AuthError);
    expect((error as Error).message).toBe(
      'Login at /otp/verify failed with 400: {"message":"bad"}',
    );
    const sentBody = String(api.calls[1]?.body);
    expect(sentBody).toContain('"otp":"000000"');
    expect(client.redactor.redact(sentBody)).not.toContain("000000");
  });
});
