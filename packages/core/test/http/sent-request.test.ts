import { DEMO_USERS } from "@spectarum-examples/demo-api/credentials";
import { describe, expect, it } from "vitest";
import {
  createClient,
  expectStatus,
  HttpStatusError,
  REDACTED,
  Redactor,
  toCurl,
} from "../../src/index.js";
import { sentRequest } from "../../src/internal.js";
import { categories, demo } from "../resources/fixtures.js";

describe("response.request", () => {
  it("records the request as sent, with credentials masked", async () => {
    const { config, transport } = demo();
    const api = createClient(config, { categories }, { transport });
    const res = await api.categories.create(
      { name: `Masked ${DEMO_USERS.admin.password}`, imageUrl: null },
      { expect: 201 },
    );
    expect(res.request).toMatchObject({
      method: "POST",
      url: "http://store.test/api/v1/categories",
      headers: { authorization: REDACTED, "content-type": "application/json" },
    });
    expect(res.request.body).toBe(`{"name":"Masked ${REDACTED}","image_url":null}`);
  });

  it("masks sensitive fields by name, so a failure and its cURL never show a new password", async () => {
    const { config, transport } = demo();
    const api = createClient(config, { categories }, { transport });
    // Not a registered secret: only its field name says it is one.
    const res = await api.categories.http.post("/categories", {
      name: "x",
      new_password: "N3w-pass!",
    });
    expect(res.request.body).toBe(`{"name":"x","new_password":"${REDACTED}"}`);
    const error = (() => {
      try {
        expectStatus(res, 200, config.redactor);
      } catch (caught) {
        return caught as HttpStatusError;
      }
    })();
    expect(error).toBeInstanceOf(HttpStatusError);
    expect(`${error?.message}\n${toCurl(res.request)}`).not.toContain("N3w-pass!");
  });

  it("masks multipart fields by name, and keeps a body that needs no masking as it was sent", () => {
    const form = new FormData();
    form.set("user[password]", "N3w-pass!");
    form.set("name", "Ada");
    const redactor = new Redactor();
    const multipart = sentRequest(
      { method: "POST", url: "http://api.test/users", headers: {}, body: form, timeoutMs: 1 },
      redactor,
    );
    expect(multipart.form).toEqual([
      { name: "user[password]", value: REDACTED },
      { name: "name", value: "Ada" },
    ]);
    const spaced = '{ "name": "Ada",  "big": 9007199254740993 }';
    const plain = sentRequest(
      { method: "POST", url: "http://api.test/users", headers: {}, body: spaced, timeoutMs: 1 },
      redactor,
    );
    expect(plain.body).toBe(spaced);
  });
});
