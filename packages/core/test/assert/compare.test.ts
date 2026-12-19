import { describe, expect, it } from "vitest";
import { compare } from "../../src/index.js";
import { formatMismatches } from "../../src/internal.js";

describe("compare", () => {
  it("turns lenient rules on one at a time", () => {
    const actual = {
      unit_price: "10.50",
      status: "PUBLISHED",
      created_at: "2026-01-02T03:04:05.000Z",
    };
    const expected = { unitPrice: 10.5, status: "published", createdAt: "2026-01-02T03:04:05Z" };
    const paths = (lenient: Parameters<typeof compare>[2]) =>
      compare(actual, expected, lenient).map((m) => m.path);
    const all = { numbers: true, case: true, dates: true, keys: true };
    expect(paths({ lenient: { ...all, numbers: false } })).toEqual(["unitPrice"]);
    expect(paths({ lenient: { ...all, case: false } })).toEqual(["status"]);
    expect(paths({ lenient: { ...all, dates: false } })).toEqual(["createdAt"]);
    expect(paths({ lenient: { ...all, keys: false } })).toEqual([
      "unitPrice",
      "createdAt",
      "unit_price",
      "created_at",
    ]);
    expect(paths({ lenient: all })).toEqual([]);
    expect(paths({ lenient: true })).toEqual([]);
    // A rule left out is off: only the keys match by casing here.
    expect(paths({ lenient: { keys: true } })).toEqual(["unitPrice", "status", "createdAt"]);
  });

  it("finds nothing for equal values", () => {
    expect(compare({ a: [1, { b: "x" }] }, { a: [1, { b: "x" }] })).toEqual([]);
  });

  it("is exact by default; lenient on request: numeric strings, enum case, dates, key casing (Date objects always compare by instant)", () => {
    const actual = {
      unit_price: "10.50",
      status: "PUBLISHED",
      created_at: "2026-01-02T03:04:05.000Z",
      at: new Date("2026-01-02T03:04:05Z"),
    };
    const expected = {
      unitPrice: 10.5,
      status: "published",
      createdAt: "2026-01-02T03:04:05Z",
      at: "2026-01-02T03:04:05+00:00",
    };
    expect(compare(actual, expected, { lenient: true })).toEqual([]);
    const exact = ["unitPrice", "status", "createdAt", "unit_price", "created_at"];
    expect(compare(actual, expected).map((m) => m.path)).toEqual(exact);
    expect(compare(actual, expected, { lenient: false }).map((m) => m.path)).toEqual([
      "unitPrice",
      "status",
      "createdAt",
      "unit_price",
      "created_at",
    ]);
  });

  it("does not treat words with spaces or different numbers as equal", () => {
    expect(compare("Arc Lamp", "arc lamp")).toHaveLength(1);
    expect(compare("10.5", 10.51)).toHaveLength(1);
    expect(compare(null, undefined)).toHaveLength(1);
  });

  it("reports missing, different and unexpected keys with paths", () => {
    const mismatches = compare(
      { name: "Lamp", items: [{ qty: 1 }, { qty: 3 }], extra: true },
      { name: "Lamp", items: [{ qty: 1 }, { qty: 2 }], sku: "A-1" },
    );
    expect(mismatches).toEqual([
      { path: "items.1.qty", expected: 2, actual: 3, reason: "different" },
      { path: "sku", expected: "A-1", actual: undefined, reason: "missing" },
      { path: "extra", expected: undefined, actual: true, reason: "different" },
    ]);
    expect(formatMismatches(mismatches)).toBe(
      [
        "- items.1.qty: expected 2, got 3",
        '- sku: missing (expected "A-1")',
        "- extra: unexpected (got true)",
      ].join("\n"),
    );
  });

  it("ignores extra keys when partial", () => {
    expect(compare({ id: 1, name: "Lamp" }, { name: "Lamp" }, { partial: true })).toEqual([]);
  });

  it("requires arrays of the same length", () => {
    expect(compare([1, 2, 3], [1, 2])).toEqual([
      { path: "", expected: [1, 2], actual: [1, 2, 3], reason: "different" },
    ]);
  });
});
