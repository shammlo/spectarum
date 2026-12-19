import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  createSession,
  defineResource,
  fetchTransport,
  type Resource,
  resolveConfig,
} from "../../src/index.js";
import { createRunContext } from "../../src/internal.js";
import { config } from "../resources/fixtures.js";

// A customer's type is set once: create takes it, patch refuses it (as a whitelisting API does).
const customers = defineResource({
  platform: "admin",
  path: "/customers",
  sample: ({ unique }) => ({ name: unique("customer"), customerType: "business" }),
  create: { body: z.object({ name: z.string(), customerType: z.string() }) },
  patch: { body: z.object({ name: z.string() }) },
});

function scope(resource: Resource = customers) {
  const resolved = resolveConfig(config, {
    env: { ADMIN_EMAIL: "a@example.test", ADMIN_PASSWORD: "x" },
  });
  const transport = fetchTransport({
    fetch: () => Promise.reject(new Error("no request expected")),
  });
  const run = createRunContext({ runId: "sample", workerIndex: 0 });
  return createSession(resolved, { customers: resource }, { transport, run }).test();
}

describe("sample per operation", () => {
  it("sends the whole sample on create", async () => {
    const { body } = await scope().build(customers);
    expect(body).toMatchObject({ customerType: "business" });
  });

  it("keeps only the fields a patch body takes", async () => {
    const { body } = await scope().build(customers, undefined, { operation: "patch" });
    expect(Object.keys(body)).toEqual(["name"]);
  });

  it("uses an operation's own sample", async () => {
    const own = defineResource({
      ...customers,
      patch: { body: z.object({ name: z.string() }), sample: () => ({ name: "Renamed" }) },
    });
    const { body } = await scope(own).build(own, undefined, { operation: "patch" });
    expect(body).toEqual({ name: "Renamed" });
  });
});
