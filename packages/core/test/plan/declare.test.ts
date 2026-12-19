import { describe, expect, it } from "vitest";
import { suite, testCase } from "../../src/index.js";
import { declarePlan, rootsOf } from "../../src/internal.js";

const noop = () => {};

describe("declarePlan", () => {
  it("walks suites in order, nesting children inside their suite", () => {
    const products = suite(
      "Products",
      [
        suite("create", [testCase("creates a record", noop, { tags: ["smoke"] })], {
          skip: "flaky",
        }),
        testCase("lists", noop),
      ],
      { tags: ["api"] },
    );
    const lines: string[] = [];
    let depth = 0;
    declarePlan(
      { products },
      {
        suite(node, children) {
          lines.push(`${"  ".repeat(depth)}describe ${node.title}${node.skip ? " (skip)" : ""}`);
          depth += 1;
          children();
          depth -= 1;
        },
        case(node, planned) {
          lines.push(`${"  ".repeat(depth)}test ${node.title} ${planned.id} [${planned.tags}]`);
        },
      },
    );
    expect(lines).toEqual([
      "describe Products",
      "  describe create (skip)",
      "    test creates a record products/create/creates-a-record [api,smoke]",
      "  test lists products/lists [api]",
    ]);
  });

  it("takes one node, a list, or a module of suites", () => {
    const a = suite("A", [testCase("x", noop)]);
    const b = testCase("B", noop);
    expect(rootsOf(a)).toEqual([a]);
    expect(rootsOf([a, b])).toEqual([a, b]);
    expect(rootsOf({ a, b })).toEqual([a, b]);
    expect(() => rootsOf({ a, helper: 1 } as never)).toThrow(
      '"helper" is not a suite or a case; export only suites from the module you register.',
    );
  });
});
