import { describe, expect, it } from "vitest";
import { slug, suite, testCase } from "../../src/index.js";
import { planCases } from "../../src/internal.js";

const noop = () => {};

describe("suite and testCase", () => {
  it("are frozen data", () => {
    const plan = suite("Products", [testCase("creates", noop)], { tags: ["api"] });
    expect(Object.isFrozen(plan)).toBe(true);
    expect(plan).toMatchObject({ kind: "spectarum.suite", title: "Products", tags: ["api"] });
  });

  it("rejects sibling titles that would share an id", () => {
    expect(() =>
      suite("Products", [testCase("Creates a record", noop), testCase("creates a record!", noop)]),
    ).toThrow(
      'Suite "Products" has two children titled "creates a record!"; titles must be unique so every test has its own id.',
    );
  });

  it("rejects empty titles and non-node children", () => {
    expect(() => testCase("  ", noop)).toThrow('Titles must contain letters or digits, got "  ".');
    expect(() => suite("S", [{} as never])).toThrow(
      'Suite "S" has a child that is not a suite or a case.',
    );
  });
});

describe("planCases", () => {
  const plan = suite(
    "Products",
    [
      suite("create", [
        testCase("creates a valid record", noop, { tags: ["smoke"] }),
        testCase("rejects name longer than 150 (too_long)", noop, { tags: ["negative"] }),
      ]),
      suite("delete", [testCase("removes the record (then 404)", noop)], { skip: "no delete yet" }),
    ],
    { tags: ["api"] },
  );

  it("flattens in order with stable ids, title paths and inherited tags", () => {
    expect(planCases(plan).map(({ body: _body, ...c }) => c)).toEqual([
      {
        id: "products/create/creates-a-valid-record",
        titlePath: ["Products", "create", "creates a valid record"],
        tags: ["api", "smoke"],
        status: "run",
        only: false,
      },
      {
        id: "products/create/rejects-name-longer-than-150-too-long",
        titlePath: ["Products", "create", "rejects name longer than 150 (too_long)"],
        tags: ["api", "negative"],
        status: "run",
        only: false,
      },
      {
        id: "products/delete/removes-the-record-then-404",
        titlePath: ["Products", "delete", "removes the record (then 404)"],
        tags: ["api"],
        status: "skip",
        skipReason: "no delete yet",
        only: false,
      },
    ]);
  });

  it("filters by tag and by title", () => {
    expect(planCases(plan, { tags: ["smoke"] }).map((c) => c.id)).toEqual([
      "products/create/creates-a-valid-record",
    ]);
    expect(planCases(plan, { grep: /create › rejects/ }).map((c) => c.id)).toEqual([
      "products/create/rejects-name-longer-than-150-too-long",
    ]);
  });

  it("skips everything else when a node is only", () => {
    const focused = suite("S", [
      testCase("a", noop),
      suite("b", [testCase("c", noop)], { only: true }),
    ]);
    expect(planCases(focused).map((c) => [c.id, c.status, c.skipReason])).toEqual([
      ["s/a", "skip", "another case is marked only"],
      ["s/b/c", "run", undefined],
    ]);
  });

  it("rejects two root suites with the same id", () => {
    const a = suite("Products", [testCase("x", noop)]);
    expect(() => planCases([a, a])).toThrow(
      'Two cases share the id "products/x"; give one another title.',
    );
  });

  it("slugs titles", () => {
    expect(slug("Rejects name longer than 150 (too_long)")).toBe(
      "rejects-name-longer-than-150-too-long",
    );
    expect(slug("Café › ÉTÉ")).toBe("cafe-ete");
    expect(slug("rejects price of -1")).toBe("rejects-price-of-minus-1");
    expect(slug("rejects price of 1")).toBe("rejects-price-of-1");
    expect(slug("rejects a 1-2 range")).toBe("rejects-a-1-2-range");
  });
});
