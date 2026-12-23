import type { SpectarumConfig } from "../config/config.js";
import type { PermissionName } from "../config/register.js";
import { about, isSuite, type PlanNode, requestOf } from "./plan.js";

/** The config's `suites`: checks every suite of a kind gets, unless it says otherwise. */
export interface SuiteDefaults {
  /** For every `crudSuite`. */
  readonly api?: ApiSuiteDefaults;
  /** For every `formSuite`, `tableSuite` and `detailSuite` of `@spectarum/playwright/forms`. */
  readonly web?: WebSuiteDefaults;
}

/**
 * Checks every `crudSuite` gets. The suite's own setting wins, `false` included. One with nothing to
 * check on a resource adds no case, such as protected fields on a read-only one. One that lacks what
 * it needs, such as a stated `permission`, is an error before any of the suite's tests start.
 */
export interface ApiSuiteDefaults {
  /** Requests without credentials are refused, on platforms with an `auth`. */
  readonly unauthenticated?: boolean | { readonly status?: number | readonly number[] };
  /** Each stated `permission` is enforced, on the `access` platform. */
  readonly permissions?: boolean | { readonly denied?: number | readonly number[] };
  /** A request cannot set a field its body's schema leaves out. */
  readonly protectedFields?:
    | boolean
    | {
        readonly as?: string | readonly PermissionName[];
        readonly refused?: number | readonly number[];
      };
  /** A value exactly at each limit of a body's schema is accepted. */
  readonly boundaries?: boolean;
}

/** Checks every web suite gets; `@spectarum/playwright` adds what it takes. */
// biome-ignore lint/suspicious/noEmptyInterface: filled in by runner adapters.
export interface WebSuiteDefaults {}

/** The keys `suites.api` takes, and those of each one's object. */
export const API_DEFAULT_KEYS: Readonly<Record<keyof ApiSuiteDefaults, readonly string[]>> = {
  unauthenticated: ["status"],
  permissions: ["denied"],
  protectedFields: ["as", "refused"],
  boundaries: [],
};

/** There is nothing for a check to try: fine for one the config turns on, not for one asked for. */
export class NothingToCheck extends TypeError {}

/** What a suite is built again with. */
export interface Defaults {
  api(platform: string): ApiSuiteDefaults;
  readonly web: WebSuiteDefaults;
}

const rebuilders = new WeakMap<PlanNode, (defaults: Defaults) => PlanNode>();

/** Notes how to build a generated suite again once the config's defaults are known. */
export function rebuildable<T extends PlanNode>(
  node: T,
  rebuild: (defaults: Defaults) => PlanNode,
): T {
  rebuilders.set(node, rebuild);
  return node;
}

/** The parts of a config that decide a suite's defaults. */
export type DefaultsConfig = Pick<SpectarumConfig, "platforms" | "suites" | "access">;

/**
 * The suites with the config's defaults in them: suites are made before a config is known. Throws
 * one error that lists every suite the defaults cannot be checked on.
 */
export function withDefaults<T extends PlanNode>(
  nodes: readonly T[],
  config: DefaultsConfig | undefined,
): readonly T[] {
  const { suites, access } = config ?? {};
  if (!suites) return nodes;
  const { permissions, unauthenticated, ...rest } = suites.api ?? {};
  if (permissions && !access?.provision) throw new TypeError(`suites.api.${NEEDS_ACCESS}`);
  const defaults: Defaults = {
    api: (platform) => ({
      ...rest,
      // A platform nobody signs in to refuses nobody.
      ...(unauthenticated && config?.platforms[platform]?.auth && { unauthenticated }),
      // Users are made on one platform, and mean nothing on another.
      ...(permissions && access?.platform === platform && { permissions }),
    }),
    web: suites.web ?? {},
  };
  const problems: string[] = [];
  const built = nodes.map((node) => apply(node, defaults, problems) as T);
  if (problems.length > 0) {
    throw new TypeError(
      `The config's \`suites\` turn on checks these cannot make:\n${problems.map((problem) => `  - ${problem}`).join("\n")}`,
    );
  }
  return built;
}

export const NEEDS_ACCESS =
  "permissions: needs `access` with `provision` in the config, to make users with exact permissions";

function apply(node: PlanNode, defaults: Defaults, problems: string[]): PlanNode {
  let built = node;
  try {
    built = rebuilders.get(node)?.(defaults) ?? node;
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
    problems.push(error.message);
    return node;
  }
  if (!isSuite(built)) return built;
  const children = built.children.map((child) => apply(child, defaults, problems));
  if (
    children.every(
      (child, index) =>
        child === (built as typeof node & { children: readonly PlanNode[] }).children[index],
    )
  ) {
    return built;
  }
  const copy = Object.freeze({ ...built, children: Object.freeze(children) });
  const request = requestOf(built);
  return request ? about(copy, request) : copy;
}
