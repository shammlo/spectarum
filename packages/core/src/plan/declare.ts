import type { Resource } from "../resources/resource.js";
import { type DefaultsConfig, withDefaults } from "./defaults.js";
import {
  isCase,
  isSuite,
  type PlanNode,
  type PlannedCase,
  planCases,
  slug,
  type TestCase,
  type TestSuite,
} from "./plan.js";

type Resources = Readonly<Record<string, Resource>>;

/** Suites to run: one, a list, or a module of them (`import * as suites from "./suites"`). */
export type Suites<TResources extends Resources = Resources> =
  | PlanNode<TResources>
  | readonly PlanNode<TResources>[]
  | Readonly<Record<string, PlanNode<TResources>>>;

/** How a runner declares the tree: its own `describe` and `test`. */
export interface PlanDeclarer<TResources extends Resources = Resources> {
  /** Declares a group; call `children` inside it so they are declared within. */
  suite(node: TestSuite<TResources>, children: () => void): void;
  /** Declares one test. `planned` has its id, title path and inherited tags. */
  case(node: TestCase<TResources>, planned: PlannedCase<TResources>): void;
}

/**
 * Walks suites in declaration order for a runner adapter, which maps each suite to its own
 * `describe` and each case to a `test`. Skip and only are left to the runner: read them from
 * `node`, and run `planned` regardless of its `status`. With the config, its `suites` defaults
 * apply.
 */
export function declarePlan<TResources extends Resources>(
  suites: Suites<TResources>,
  declarer: PlanDeclarer<TResources>,
  config?: DefaultsConfig,
): void {
  const roots = withDefaults(
    rootsOf(suites) as readonly PlanNode[],
    config,
  ) as readonly PlanNode<TResources>[];
  const planned = new Map(planCases(roots).map((entry) => [entry.id, entry]));
  const visit = (node: PlanNode<TResources>, path: readonly string[]) => {
    const titlePath = [...path, node.title];
    if (isSuite(node)) {
      const group = node as TestSuite<TResources>;
      declarer.suite(group, () => {
        for (const child of group.children) visit(child, titlePath);
      });
      return;
    }
    const entry = planned.get(titlePath.map(slug).join("/"));
    if (!entry) throw new Error(`No planned case for "${titlePath.join(" › ")}".`);
    declarer.case(node as TestCase<TResources>, entry);
  };
  for (const root of roots) visit(root, []);
}

/** The suites and cases in `suites`; other exports of a suites module are an error. */
export function rootsOf<TResources extends Resources>(
  suites: Suites<TResources>,
): readonly PlanNode<TResources>[] {
  if (isSuite(suites) || isCase(suites)) return [suites as PlanNode<TResources>];
  if (Array.isArray(suites)) return suites as readonly PlanNode<TResources>[];
  return Object.entries(suites as Readonly<Record<string, unknown>>)
    .filter(([name, value]) => {
      if (isSuite(value) || isCase(value)) return true;
      throw new TypeError(
        `"${name}" is not a suite or a case; export only suites from the module you register.`,
      );
    })
    .map(([, value]) => value as PlanNode<TResources>);
}
