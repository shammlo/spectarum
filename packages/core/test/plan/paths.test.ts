import { describe, expect, it } from "vitest";
import { applyCase, deletePath, getPath, setPath, splitFields } from "../../src/plan/paths.js";

describe("body paths", () => {
  const body = {
    name: "Desk",
    address: { city: "Erbil", zip: "44001" },
    items: [{ q: 1 }, { q: 2 }],
  };

  it("sets a nested field and keeps its siblings, without changing the original", () => {
    const next = setPath(body, "address.city", "");
    expect(next.address).toEqual({ city: "", zip: "44001" });
    expect(body.address.city).toBe("Erbil");
    expect(setPath(body, "items.1.q", 0).items).toEqual([{ q: 1 }, { q: 0 }]);
    expect(body.items[1]).toEqual({ q: 2 });
  });

  it("makes the objects and arrays on the way when they are missing", () => {
    expect(setPath({}, "user.email", "x")).toEqual({ user: { email: "x" } });
    expect(setPath({}, "items.0.q", 0)).toEqual({ items: [{ q: 0 }] });
  });

  it("takes a nested field or an array element out", () => {
    expect(deletePath(body, "address.zip")).toEqual({ ...body, address: { city: "Erbil" } });
    expect(deletePath(body, "items.0")?.items).toEqual([{ q: 2 }]);
    expect(deletePath(body, "owner.email")).toBeUndefined();
    expect(body.address).toEqual({ city: "Erbil", zip: "44001" });
  });

  it("reads a nested value", () => {
    expect(getPath(body, "items.1.q")).toBe(2);
    expect(getPath(body, "owner.email")).toBeUndefined();
  });

  it("applies a case: dotted data, then the fields to leave out", () => {
    const { top, paths } = splitFields({ name: "", "address.city": "" });
    expect(top).toEqual({ name: "" });
    expect(applyCase(body, paths, ["address.zip", "name"], "t")).toEqual({
      address: { city: "" },
      items: body.items,
    });
    expect(() => applyCase(body, [], ["owner.email"], "rejects missing owner.email")).toThrow(
      '"rejects missing owner.email": the valid body has no owner',
    );
  });
});
