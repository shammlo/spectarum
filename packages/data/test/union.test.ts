import {
  type CaseResult,
  createSession,
  crudSuite,
  defineConfig,
  defineResource,
  resolveConfig,
  runPlan,
  type Transport,
} from "@spectarum/core";
import { createRunContext, planCases } from "@spectarum/core/internal";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { schemaData } from "../src/index.js";

const Shipment = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("pickup"), note: z.string().max(10), branchId: z.int().min(1) }),
  z.strictObject({
    kind: z.literal("delivery"),
    note: z.string().max(10),
    address: z.string().min(3),
  }),
]);

const shipments = defineResource({
  platform: "api",
  path: "/shipments",
  retrieve: { response: z.object({ id: z.number(), kind: z.string() }) },
  create: { body: Shipment },
  delete: true,
});

/**
 * An API that validates each body with the schema itself (refusing unknown fields), answers
 * DRF-style errors, and records how many fields each rejection names.
 */
function fakeApi(rejected: string[][]): Transport {
  const stored = new Map<number, Record<string, unknown>>();
  let next = 1;
  const json = (status: number, body: unknown) => ({
    status,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return {
    async send(request) {
      const url = new URL(request.url);
      const id = Number(url.pathname.split("/").at(-1));
      if (request.method === "POST") {
        const body = JSON.parse(String(request.body)) as Record<string, unknown>;
        if (body.kind === undefined) return json(400, { kind: ["This field is required."] });
        const parsed = Shipment.safeParse(body);
        if (!parsed.success) {
          const errors: Record<string, string[]> = {};
          for (const issue of parsed.error.issues) {
            const field = issue.path.join(".") || "non_field_errors";
            errors[field] = [...(errors[field] ?? []), drfMessage(issue)];
          }
          rejected.push(Object.keys(errors));
          return json(400, errors);
        }
        const record = { id: next++, ...parsed.data };
        stored.set(record.id, record);
        return json(201, record);
      }
      const record = stored.get(id);
      if (!record) return json(404, { detail: "Not found." });
      if (request.method === "DELETE") {
        stored.delete(id);
        return { status: 204, headers: {}, body: "" };
      }
      return json(200, record);
    },
  } as Transport;
}

/** DRF's wording for a zod issue, so the fake answers as a Django API would. */
function drfMessage(issue: z.core.$ZodIssue): string {
  const { code } = issue;
  if (code === "invalid_type" && issue.message.includes("received undefined")) {
    return "This field is required.";
  }
  if (code === "too_big")
    return `Ensure this field has no more than ${String(issue.maximum)} characters.`;
  if (code === "too_small" && issue.origin === "string") {
    return `Ensure this field has at least ${String(issue.minimum)} characters.`;
  }
  if (code === "too_small")
    return `Ensure this value is greater than or equal to ${String(issue.minimum)}.`;
  if (code === "invalid_union" || code === "invalid_value") return "Not a valid choice.";
  return issue.message;
}

const failures = (results: readonly CaseResult[]) =>
  results
    .filter((r) => r.status === "failed")
    .map((r) => `${r.id}: ${(r.error as Error).message.split("\n").slice(0, 6).join(" | ")}`);

describe("crudSuite over a union body", () => {
  it("builds each branch's case as that branch, and every case passes", async () => {
    const config = defineConfig({
      platforms: { api: { baseUrl: "http://api.test" } },
      data: schemaData({ faker: false }),
    });
    const run = createRunContext({ runId: "union1", workerIndex: 0, seed: 3 });
    const rejected: string[][] = [];
    const session = createSession(
      resolveConfig(config, { env: {} }),
      { shipments },
      {
        transport: fakeApi(rejected),
        run,
      },
    );
    const plan = crudSuite(shipments, { create: true });
    expect(planCases(plan).map((c) => c.id)).toContain(
      "shipments/create/rejects-missing-branchid-when-kind-is-pickup",
    );
    // Many seeds: a case built as the wrong branch would be accepted on some of them.
    for (let attempt = 0; attempt < 5; attempt++) {
      expect(failures(await runPlan(plan, session))).toEqual([]);
    }
    // Each payload is valid but for what its case is about: one field, never a mix of branches.
    expect(rejected.filter((fields) => fields.length !== 1)).toEqual([]);
  });
});
