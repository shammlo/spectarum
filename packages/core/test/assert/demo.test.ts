import { DEMO_USERS } from "@spectarum-examples/demo-api/credentials";
import { expect, it } from "vitest";
import { createAssert, createClient, SpectarumAssertionError } from "../../src/index.js";
import { demo, products } from "../resources/fixtures.js";

it("produces a bug-report message for an accepted invalid payload, without secrets", async () => {
  const { config, transport } = demo();
  const api = createClient(config, { products }, { transport });
  const assert = createAssert({
    redactor: config.redactor,
    title: "Products › create › rejects name longer than 150 (too_long)",
  });
  // 140 characters is within the demo's limit, so the API accepts it: the assertion must fail.
  const res = await api.products.create({
    name: "x".repeat(140),
    sku: "DEMO-140",
    price: 49.9,
    categoryId: 1,
  });

  let error: unknown;
  try {
    assert.fieldError(res, "name", "too_long");
  } catch (caught) {
    error = caught;
  }
  expect(error).toBeInstanceOf(SpectarumAssertionError);
  const message = (error as Error).message;
  expect(message).toMatch(
    /^Products › create › rejects name longer than 150 \(too_long\)\n\n {2}Expected 4xx with a "too_long" error on "name", got 201 Created\./,
  );
  expect(message).toContain("The API accepted an invalid payload.");
  expect(message).toContain('"name":"xxxxxxxxxxxxxxxxxxxxxxxx…(140 chars)"');
  expect(message).toContain("curl -X POST 'http://store.test/api/v1/products'");
  expect(message).toContain("-H 'authorization: [redacted]'");
  expect(message).not.toContain(DEMO_USERS.admin.password);
});
