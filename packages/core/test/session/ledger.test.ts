import { describe, expect, it } from "vitest";
import { CleanupError, CleanupLedger, type HttpResponse } from "../../src/index.js";

function response(status: number, message?: string): HttpResponse {
  return {
    request: { method: "DELETE", url: "http://api.test/things/1", headers: {} },
    status,
    ok: status >= 200 && status < 300,
    headers: {},
    body: undefined,
    raw: undefined,
    error: message
      ? { status, category: "conflict", message, fields: [], adapter: "generic" }
      : undefined,
    durationMs: 1,
  } as HttpResponse;
}

describe("CleanupLedger", () => {
  it("runs entries newest first, one at a time", async () => {
    const ledger = new CleanupLedger();
    const order: string[] = [];
    for (const label of ["category", "product", "order"]) {
      ledger.add({ label, remove: async () => void order.push(label) });
    }
    const report = await ledger.flush();
    expect(order).toEqual(["order", "product", "category"]);
    expect(report.ok).toBe(true);
    expect(ledger.size).toBe(0);
  });

  it("judges responses: 2xx deleted, 404/410 already gone, anything else left behind", async () => {
    const ledger = new CleanupLedger();
    ledger.add({ label: "a", remove: async () => response(204) });
    ledger.add({ label: "b", remove: async () => response(404) });
    ledger.add({ label: "c", remove: async () => response(410) });
    ledger.add({ label: "d", remove: async () => response(409, "Still in use.") });
    ledger.add({ label: "e", remove: async () => response(403) });

    const report = await ledger.flush();
    expect(report.results.map((r) => [r.label, r.outcome])).toEqual([
      ["e", "left-behind"],
      ["d", "left-behind"],
      ["c", "already-gone"],
      ["b", "already-gone"],
      ["a", "deleted"],
    ]);
    expect(report.ok).toBe(false);
    expect(String(report)).toBe(
      [
        "Cleanup: 1 deleted, 2 already gone, 2 left behind",
        "  - e: DELETE http://api.test/things/1 → 403 Forbidden",
        "  - d: DELETE http://api.test/things/1 → 409 Conflict: Still in use.",
      ].join("\n"),
    );
  });

  it("tries entries left behind again while others are still being deleted", async () => {
    const ledger = new CleanupLedger();
    const calls: string[] = [];
    let productGone = false;
    // The product was moved to a newer category, so newest first hits the category too early.
    ledger.add({
      label: "product",
      remove: async () => {
        calls.push("product");
        productGone = true;
        return response(204);
      },
    });
    ledger.add({
      label: "category",
      remove: async () => {
        calls.push("category");
        return response(productGone ? 204 : 409, "Category still has products.");
      },
    });
    ledger.add({
      label: "locked",
      remove: async () => {
        calls.push("locked");
        return response(403);
      },
    });

    const report = await ledger.flush();
    expect(calls).toEqual(["locked", "category", "product", "locked", "category", "locked"]);
    expect(report.results.map((r) => [r.label, r.outcome])).toEqual([
      ["locked", "left-behind"],
      ["category", "deleted"],
      ["product", "deleted"],
    ]);
  });

  it("keeps going after a cleanup throws, and reports why", async () => {
    const ledger = new CleanupLedger();
    let ran = false;
    ledger.add({
      label: "first",
      remove: async () => {
        ran = true;
      },
    });
    ledger.add({
      label: "broken",
      remove: async () => {
        throw new Error("connection refused");
      },
    });
    const report = await ledger.flush();
    expect(ran).toBe(true);
    expect(report.leftBehind).toEqual([
      { label: "broken", outcome: "left-behind", reason: "connection refused" },
    ]);
  });

  it("forgets a record by key", async () => {
    const ledger = new CleanupLedger();
    ledger.add({ label: "x", key: "admin /x/1", remove: async () => response(204) });
    expect(ledger.forget("admin /x/1")).toBe(true);
    expect(ledger.forget("admin /x/1")).toBe(false);
    expect((await ledger.flush()).results).toEqual([]);
  });

  it("assertClean throws a CleanupError listing what was left", async () => {
    const ledger = new CleanupLedger();
    ledger.add({
      label: "orders 7",
      remove: async () => response(409, "Paid orders cannot be deleted."),
    });
    const report = await ledger.flush();
    expect(() => report.assertClean()).toThrow(CleanupError);
    expect(() => report.assertClean()).toThrow(
      /1 record\(s\) could not be cleaned up[\s\S]*orders 7: DELETE .* 409 Conflict: Paid orders/,
    );
  });
});

describe("cleanup concurrency", () => {
  it("removes that many at once, newest first, and retries a parent its child blocked", async () => {
    const ledger = new CleanupLedger({ concurrency: 3 });
    let active = 0;
    let most = 0;
    const order: string[] = [];
    const gone = new Set<string>();
    const remove = (label: string, child?: string) => async () => {
      active++;
      most = Math.max(most, active);
      order.push(label);
      await new Promise((done) => setTimeout(done, 5));
      active--;
      // A parent is refused while its child is still there.
      if (child && !gone.has(child)) throw new Error(`${label} still has ${child}`);
      gone.add(label);
    };
    ledger.add({ label: "category", remove: remove("category", "product") });
    for (let n = 1; n <= 5; n++) ledger.add({ label: `note ${n}`, remove: remove(`note ${n}`) });
    ledger.add({ label: "product", remove: remove("product") });
    const report = await ledger.flush();
    expect(most).toBe(3);
    expect(order.slice(0, 3)).toEqual(["product", "note 5", "note 4"]);
    expect(report.ok).toBe(true);
    expect(gone.size).toBe(7);
  });

  it("is a config option", async () => {
    const { resolveConfig } = await import("../../src/index.js");
    expect(() =>
      resolveConfig({
        platforms: { a: { baseUrl: "http://a.test" } },
        cleanup: { concurrency: 0 },
      }),
    ).toThrow(/cleanup.concurrency: must be a whole number above 0/);
    expect(
      resolveConfig({ platforms: { a: { baseUrl: "http://a.test" } }, cleanup: { concurrency: 4 } })
        .cleanupConcurrency,
    ).toBe(4);
  });
});
