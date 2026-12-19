import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  createSession,
  defineResource,
  formatLatency,
  LatencyRecorder,
  latencySummary,
  resolveConfig,
  type Transport,
} from "../../src/index.js";
import { createRunContext, percentile } from "../../src/internal.js";
import { saveLatency } from "../../src/internal-node.js";
import { clearSharedTokens, readLatency } from "../../src/node/index.js";

const products = defineResource({
  platform: "admin",
  path: "/products",
  retrieve: { response: z.object({ id: z.number(), name: z.string() }) },
  create: { body: z.object({ name: z.string() }) },
  delete: {},
});

/** Creates answer at once; reads of a missing record answer 404; deletes answer 204. */
const transport: Transport = {
  async send(request) {
    const json = (status: number, body: unknown) => ({
      status,
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    if (request.method === "POST") return json(201, { id: 1, name: "lamp" });
    if (request.method === "DELETE") return { status: 204, headers: {}, body: "" };
    return request.url.endsWith("/1") ? json(200, { id: 1, name: "lamp" }) : json(404, {});
  },
};

describe("latency", () => {
  it("takes nearest-rank percentiles", () => {
    const sorted = Array.from({ length: 20 }, (_, i) => i + 1);
    expect(percentile(sorted, 50)).toBe(10);
    expect(percentile(sorted, 95)).toBe(19);
    expect(percentile([7], 95)).toBe(7);
    expect(percentile([], 50)).toBe(0);
  });

  it("summarises per operation, slowest p95 first", () => {
    const recorder = new LatencyRecorder();
    for (const ms of [10, 20, 30, 40, 400]) recorder.record("products.create", ms);
    recorder.record("products.retrieve", 5);
    recorder.record("products.retrieve", Number.NaN);
    recorder.record("products.retrieve", -1);
    expect(recorder.summary()).toEqual([
      { operation: "products.create", count: 5, p50: 30, p95: 400, max: 400 },
      { operation: "products.retrieve", count: 1, p50: 5, p95: 5, max: 5 },
    ]);
    expect(formatLatency(recorder.summary())).toBe(
      [
        "operation          count  p50 ms  p95 ms  max ms",
        "products.create        5      30     400     400",
        "products.retrieve      1       5       5       5",
      ].join("\n"),
    );
    expect(latencySummary([])).toEqual([]);
  });

  it("records each request of a session under its resource and operation, not its cleanup", async () => {
    const session = createSession(
      resolveConfig({ platforms: { admin: { baseUrl: "http://api.test" } } }),
      { products },
      { transport, run: createRunContext({ runId: "latency1", workerIndex: 0 }) },
    );
    const test = session.test();
    await test.api.products.create({ name: "lamp" }, { expect: 201 });
    await test.api.products.retrieve(1, { expect: 200 });
    // A failed status is still a timed request.
    await expect(test.api.products.retrieve(2, { expect: 200 })).rejects.toThrow();
    await test.close(); // DELETE /products/1: cleanup, not timed
    await session.close();
    const counts = session.latency.summary().map(({ operation, count }) => [operation, count]);
    expect(counts.sort()).toEqual([
      ["products.create", 1],
      ["products.retrieve", 2],
    ]);
  });

  it("saves workers' samples in the run folder and reads them back", async () => {
    const runId = `lat${randomBytes(4).toString("hex")}`;
    try {
      await saveLatency([{ operation: "products.create", ms: 12 }], runId);
      await saveLatency([], runId);
      await saveLatency([{ operation: "products.create", ms: 30 }], runId);
      expect(
        readLatency(runId)
          .map((sample) => sample.ms)
          .sort(),
      ).toEqual([12, 30]);
    } finally {
      await clearSharedTokens(runId);
    }
    expect(readLatency(runId)).toEqual([]);
  });
});
