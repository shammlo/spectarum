import { describe, expect, it } from "vitest";
import { crudSuite, defineResource } from "../../src/index.js";
import { planCases } from "../../src/internal.js";
import { Category, CategoryCreate } from "../resources/fixtures.js";

const categories = defineResource({
  platform: "admin",
  path: "/categories",
  retrieve: { response: Category },
  create: { body: CategoryCreate },
  update: true,
  delete: true,
});

const ids = (plan: ReturnType<typeof crudSuite>) => planCases(plan).map((planned) => planned.id);

describe("crudSuite without options", () => {
  it("tests every operation the resource has, as with empty options", () => {
    expect(ids(crudSuite(categories))).toEqual(ids(crudSuite(categories, {})));
    expect(ids(crudSuite(categories))).toEqual(
      expect.arrayContaining([
        "categories/create/creates-a-record",
        "categories/retrieve/returns-the-record",
        "categories/update/replaces-the-record",
        "categories/delete/removes-the-record",
      ]),
    );
  });

  it("leaves out only what is set to false", () => {
    const without = ids(crudSuite(categories, { update: false }));
    expect(without.some((id) => id.startsWith("categories/update/"))).toBe(false);
    expect(without).toContain("categories/delete/removes-the-record");
  });
});
