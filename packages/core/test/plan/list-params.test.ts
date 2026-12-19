import { describe, expect, it } from "vitest";
import {
  boundOf,
  type Filter,
  orderingOnWire,
  statedFeatures,
} from "../../src/plan/list-support.js";
import type { CaseContext } from "../../src/plan/plan.js";
import type { Resource } from "../../src/resources/resource.js";

const resource = { platform: "admin" } as unknown as Resource;
const contextWith = (requestKeys?: "snake") =>
  ({ http: () => ({ platform: { requestKeys } }) }) as unknown as CaseContext;

describe("ordering on the wire", () => {
  it("sends descending as a leading minus by default, snake-cased on a snake platform", () => {
    const query = { ordering: "-createdAt,name" };
    expect(orderingOnWire(contextWith(), resource, query, { ordering: "ordering" })).toEqual(query);
    expect(orderingOnWire(contextWith("snake"), resource, query, { ordering: "ordering" })).toEqual(
      {
        ordering: "-created_at,name",
      },
    );
  });

  it("sends the direction in its own parameter when the API takes one", () => {
    const param = { ordering: "sortBy", direction: "order" };
    expect(orderingOnWire(contextWith(), resource, { sortBy: "-createdAt" }, param)).toEqual({
      sortBy: "createdAt",
      order: "desc",
    });
    expect(
      orderingOnWire(
        contextWith("snake"),
        resource,
        { sortBy: "createdAt", search: "x" },
        {
          ...param,
          directions: ["ASC", "DESC"],
        },
      ),
    ).toEqual({ sortBy: "created_at", order: "ASC", search: "x" });
  });
});

describe("filter parameters", () => {
  it("are the filter's key, with __gte and __lte for ranges, by default", () => {
    const { filters } = statedFeatures({ filters: { status: "choices", price: "range" } });
    expect(filters.map((f) => [f.param, f.min, f.max])).toEqual([
      ["status", "status__gte", "status__lte"],
      ["price", "price__gte", "price__lte"],
    ]);
  });

  it("are built from a template with the operator each kind sends", () => {
    const { filters } = statedFeatures({
      params: { filter: "filter[{field}][{op}]", operators: { contains: "like" } },
      filters: { status: "choices", fullName: "contains", createdAt: "date-range" },
    });
    expect(filters.map((f) => [f.param, f.field])).toEqual([
      ["filter[status][eq]", "status"],
      ["filter[fullName][like]", "fullName"],
      ["filter[createdAt][eq]", "createdAt"],
    ]);
    expect([filters[2]?.min, filters[2]?.max]).toEqual([
      "filter[createdAt][gte]",
      "filter[createdAt][lte]",
    ]);
  });

  it("send a date range's bounds as a day when the filter takes days", () => {
    const { filters } = statedFeatures({
      filters: {
        createdAt: { kind: "date-range", min: "created_after", max: "created_before", day: true },
        updatedAt: "date-range",
      },
    });
    const [days, stamps] = filters as [Filter, Filter];
    expect(boundOf(days, "2026-12-16T07:02:17.758Z")).toBe("2026-12-16");
    expect(boundOf(stamps, "2026-12-16T07:02:17.758Z")).toBe("2026-12-16T07:02:17.758Z");
  });
});
