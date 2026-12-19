import { describe, expect, it } from "vitest";
import {
  CleanupLedger,
  createClient,
  defineResource,
  resolveConfig,
  SlowResponseError,
  type Transport,
} from "../../src/index.js";
import { createRunContext } from "../../src/internal.js";

/** Answers after `slowMs` for paths in `slow`, at once otherwise. */
function transport(slow: readonly string[], slowMs = 60): Transport {
  return {
    async send(request) {
      const path = new URL(request.url).pathname;
      if (slow.some((prefix) => path.startsWith(prefix))) {
        await new Promise((done) => setTimeout(done, slowMs));
      }
      const body = request.method === "DELETE" ? "" : JSON.stringify({ id: 1, name: "x" });
      return { status: request.method === "DELETE" ? 204 : 200, headers: {}, body };
    },
  };
}

const items = defineResource({
  platform: "admin",
  path: "/items",
  retrieve: { maxDurationMs: 20 },
  create: {},
  delete: true,
});

describe("maxDurationMs", () => {
  it("fails a call slower than its operation's budget, and passes a quick one", async () => {
    const config = resolveConfig({ platforms: { admin: { baseUrl: "http://api.test" } } });
    const slow = createClient(config, { items }, { transport: transport(["/items/1"]) });
    const error = await slow.items.retrieve(1).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(SlowResponseError);
    expect((error as Error).message).toMatch(
      /^GET http:\/\/api\.test\/items\/1 took \d+ ms, more than its budget of 20 ms\.$/,
    );
    const quick = createClient(config, { items }, { transport: transport([]) });
    const response = await quick.items.retrieve(1);
    expect(response.responseMs).toBeLessThanOrEqual(response.durationMs);
  });

  it("takes the platform's budget for operations without one, deletes a slow create, and never judges cleanup", async () => {
    const config = resolveConfig({
      platforms: { admin: { baseUrl: "http://api.test", maxDurationMs: 20 } },
    });
    const ledger = new CleanupLedger();
    const api = createClient(config, { items }, { transport: transport(["/items"]), ledger });
    // Too slow, but the record was made: it is on the ledger all the same.
    await expect(api.items.create({ name: "x" })).rejects.toBeInstanceOf(SlowResponseError);
    expect((await ledger.flush()).results.map((result) => result.outcome)).toEqual(["deleted"]);
  });

  it("deletes a create that answered 2xx but not the status expected", async () => {
    const config = resolveConfig({ platforms: { admin: { baseUrl: "http://api.test" } } });
    const ledger = new CleanupLedger();
    const api = createClient(config, { items }, { transport: transport([]), ledger });
    await expect(api.items.create({ name: "x" }, { expect: 201 })).rejects.toThrow();
    expect((await ledger.flush()).results.map((result) => result.outcome)).toEqual(["deleted"]);
  });
});

describe("cleanup.onlyMarked", () => {
  it("deletes a create holding a unique() value, and keeps one that does not", async () => {
    const run = createRunContext({ runId: "marked1", workerIndex: 0 });
    const marked = run.unique("item");
    let next: Record<string, unknown> = {};
    const deleted: string[] = [];
    const answering: Transport = {
      async send(request) {
        if (request.method === "DELETE") {
          deleted.push(new URL(request.url).pathname);
          return { status: 204, headers: {}, body: "" };
        }
        return { status: 201, headers: {}, body: JSON.stringify(next) };
      },
    };
    const config = resolveConfig({
      cleanup: { onlyMarked: true },
      platforms: { admin: { baseUrl: "http://api.test" } },
    });
    const ledger = new CleanupLedger();
    const api = createClient(config, { items }, { transport: answering, ledger });
    next = { id: 1, name: marked };
    await api.items.create({ name: marked });
    // An upsert answered with a record the test did not make.
    next = { id: 2, name: "Warehouse A" };
    await api.items.create({ name: marked });
    const { results } = await ledger.flush();
    expect(results.map((result) => result.outcome).sort()).toEqual(["deleted", "kept"]);
    expect(deleted).toEqual(["/items/1"]);
  });
});
