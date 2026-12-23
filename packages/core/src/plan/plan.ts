import type { Assert } from "../assert/assert.js";
import type { PermissionName } from "../config/register.js";
import type { HttpClient } from "../http/client.js";
import type { HttpMethod } from "../http/transport.js";
import type { ItemOf, ResourceClient, TypedClient } from "../resources/client.js";
import type { PathParamValue } from "../resources/path.js";
import type {
  ExistingOptions,
  FindOptions,
  Resource,
  ResourceDefinition,
} from "../resources/resource.js";
import type { StandardSchemaV1 } from "../resources/standard-schema.js";
import type { RunContext } from "../run/run-context.js";
import type { Secret } from "../secrets/secret.js";
import type { BuildOptions, Built, Overrides } from "../session/factory.js";
import type { CleanupEntry } from "../session/ledger.js";
import type { ActOptions, Actor, CallAction, Credentials } from "../session/session.js";
import { type BrowserOptions, browserProblems } from "./browser.js";

type Resources = Readonly<Record<string, Resource>>;

/**
 * What a runner gives the cases that ask for it with `needs`. Runner packages add their own:
 * `@spectarum/playwright` adds `page`.
 */
// biome-ignore lint/suspicious/noEmptyInterface: filled in by runner adapters.
export interface RunnerFixtures {}

/** What a case receives: everything bound to its own test scope. */
export interface CaseContext<TResources extends Resources = Resources> {
  /** Typed client; records it creates are deleted after the case. */
  readonly api: TypedClient<TResources>;
  /** The run's context: its id, seed and unique values. */
  readonly run: RunContext;
  /**
   * Adds headers to every request the case sends from now on, after the platform's: a tenant id,
   * `Accept-Language`. `undefined` removes one.
   */
  headers(headers: Readonly<Record<string, string | Secret | undefined>>): void;
  /** Assertions whose failures carry the case's title. */
  readonly assert: Assert;
  /** Creates a record and its dependencies, deleted after the case. */
  create<TDef extends ResourceDefinition>(
    resource: Resource<TDef>,
    overrides?: Overrides<TDef>,
  ): Promise<ItemOf<TDef>>;
  /** The payload `create` would send, with dependencies created. */
  build<TDef extends ResourceDefinition>(
    resource: Resource<TDef>,
    overrides?: Overrides<TDef>,
    options?: BuildOptions,
  ): Promise<Built<TDef>>;
  /** Picks a random existing record: seeded, never one a test created. */
  existing<TDef extends ResourceDefinition>(
    resource: Resource<TDef>,
    options?: ExistingOptions<ItemOf<TDef>>,
  ): Promise<ItemOf<TDef>>;
  /** The row whose fields match `where`, made by a test or not: `find(priceList, { productId })`. */
  find<TDef extends ResourceDefinition>(
    resource: Resource<TDef>,
    where: Readonly<Record<string, unknown>>,
    options?: FindOptions,
  ): Promise<ItemOf<TDef>>;
  /** The typed client of one resource; nested ones need their path parameters. */
  client<TDef extends ResourceDefinition>(
    resource: Resource<TDef>,
    params?: Readonly<Record<string, PathParamValue>>,
  ): ResourceClient<TDef>;
  /**
   * Acts as a user with exactly `permissions` (needs `access` in the config). `{ user: "ben" }`
   * makes it a user of its own among those with the same permissions.
   */
  as(permissions: readonly PermissionName[], options?: ActOptions): Promise<Actor>;
  /** Acts as a fixed account from `access.personas`. */
  as(persona: string): Promise<Actor>;
  /** Signs in with credentials through `access.login`: `as({ email, password })`. */
  as(credentials: Credentials): Promise<Actor>;
  /** Calls an action: `call(changePassword, { id, body }, { expect: 200 })`. */
  readonly call: CallAction;
  /** A valid body for a schema from the config's `data`, e.g. an action's. */
  generate(schema: StandardSchemaV1, name: string): Promise<Record<string, unknown>>;
  /** Every permission `access.permissions` lists. */
  allPermissions(): Promise<readonly string[]>;
  /** Registers custom cleanup. */
  cleanup(entry: CleanupEntry): void;
  /** A named step; runners show it (Playwright `test.step`), plain runs record it. */
  step<T>(title: string, body: () => Promise<T> | T): Promise<T>;
  /** The HTTP client of a platform, for requests no resource describes. */
  http(platform: string): HttpClient;
  /** What the runner gives for the case's `needs`, such as Playwright's `page`. */
  readonly fixtures: Partial<RunnerFixtures>;
}

/** What a case does, given its context; throwing fails the case. */
export type CaseBody<TResources extends Resources = Resources> = (
  context: CaseContext<TResources>,
) => Promise<void> | void;

/** Options every case and suite takes: tags, `only`, `skip`, and how its cases run. */
export interface NodeOptions {
  /** Labels for filtering, e.g. `["smoke", "negative"]`. Inherited by children. */
  readonly tags?: readonly string[];
  /** Run only this node (and other `only` nodes). For local debugging. */
  readonly only?: boolean;
  /** Skip this node; a string says why. */
  readonly skip?: boolean | string;
  /**
   * What the case needs from the runner, e.g. `["page"]` for a browser. A runner that cannot give
   * it skips the case and says why. Inherited by children.
   */
  readonly needs?: readonly string[];
  /**
   * For a suite: run its cases one after another in one worker, never side by side. For cases
   * that share state the API keeps globally (settings, counters, stats), which break when they
   * run at once.
   */
  readonly serial?: boolean;
  /**
   * The browser its cases run in, for runners that give a page: window size, language, time
   * zone, colour scheme. Playwright applies it with `test.use`. Inherited by children.
   */
  readonly browser?: BrowserOptions;
}

/** One test: its title and what it does. */
export interface TestCase<TResources extends Resources = Resources> extends NodeOptions {
  /** Marks a case. */
  readonly kind: "spectarum.case";
  /** The case's title. */
  readonly title: string;
  /** What the case does. */
  readonly body: CaseBody<TResources>;
}

/** A group of cases and suites under one title. */
export interface TestSuite<TResources extends Resources = Resources> extends NodeOptions {
  /** Marks a suite. */
  readonly kind: "spectarum.suite";
  /** The suite's title. */
  readonly title: string;
  /** Its cases and suites, in order. */
  readonly children: readonly PlanNode<TResources>[];
}

/** A case or a suite: what `crudSuite` and the other suites return. */
export type PlanNode<TResources extends Resources = Resources> =
  | TestSuite<TResources>
  | TestCase<TResources>;

/**
 * A group of cases. Suites are data: building one sends no requests and reads no environment,
 * so any runner (or none) can execute it.
 *
 * @example
 * export default suite("Products", [
 *   testCase("creates a product", async ({ create, assert }) => {
 *     const product = await create(products);
 *     assert.equal(product.status, "draft");
 *   }),
 * ]);
 */
export function suite<TResources extends Resources = Resources>(
  title: string,
  children: readonly PlanNode<TResources>[],
  options: NodeOptions = {},
): TestSuite<TResources> {
  checkTitle(title);
  const problems = browserProblems(options.browser);
  if (problems.length > 0) throw new TypeError(`Suite "${title}": ${problems.join("; ")}.`);
  const seen = new Set<string>();
  for (const child of children) {
    if (!isNode(child)) {
      throw new TypeError(`Suite "${title}" has a child that is not a suite or a case.`);
    }
    const key = slug(child.title);
    if (seen.has(key)) {
      throw new TypeError(
        `Suite "${title}" has two children titled "${child.title}"; titles must be unique so every test has its own id.`,
      );
    }
    seen.add(key);
  }
  return Object.freeze({
    kind: "spectarum.suite" as const,
    title,
    children: Object.freeze([...children]),
    ...options,
  });
}

/** One test. Its body runs with a fresh test scope; everything it creates is cleaned up. */
export function testCase<TResources extends Resources = Resources>(
  title: string,
  body: CaseBody<TResources>,
  options: NodeOptions = {},
): TestCase<TResources> {
  checkTitle(title);
  if (typeof body !== "function") throw new TypeError(`Case "${title}" needs a body function.`);
  return Object.freeze({ kind: "spectarum.case" as const, title, body, ...options });
}

/** The request a generated suite's cases are about, as its resource states it. */
export interface SuiteRequest {
  readonly platform: string;
  readonly method: HttpMethod;
  /** Under the platform's prefix, with its parameters: `/orders/:id/refund`. */
  readonly path: string;
}

const requests = new WeakMap<PlanNode, SuiteRequest>();

/** Notes what a suite's cases are about, for tools that compare suites with an API's document. */
export function about<T extends PlanNode>(node: T, request: SuiteRequest): T {
  requests.set(node, request);
  return node;
}

/** The request `about` noted: an operation's or an action's; `undefined` for any other node. */
export function requestOf(node: PlanNode): SuiteRequest | undefined {
  return requests.get(node);
}

export function isSuite(value: unknown): value is TestSuite {
  return (value as { kind?: unknown } | null)?.kind === "spectarum.suite";
}

export function isCase(value: unknown): value is TestCase {
  return (value as { kind?: unknown } | null)?.kind === "spectarum.case";
}

function isNode(value: unknown): value is PlanNode {
  return isSuite(value) || isCase(value);
}

function checkTitle(title: string): void {
  if (typeof title !== "string" || title.trim() === "" || slug(title) === "") {
    throw new TypeError(`Titles must contain letters or digits, got ${JSON.stringify(title)}.`);
  }
}

/** `Rejects name longer than 150 (too_long)` → `rejects-name-longer-than-150-too-long`. */
export function slug(title: string): string {
  return title
    .replace(/(^|\s)-(?=\d)/g, "$1minus ") // "of -1" and "of 1" are different cases
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

/** A case with everything inherited from its suites resolved. */
export interface PlannedCase<TResources extends Resources = Resources> {
  /** Stable across runs and machines: `products/create/rejects-missing-name`. */
  readonly id: string;
  /** Suite titles, then the case title. */
  readonly titlePath: readonly string[];
  /** Own and inherited tags, deduplicated. */
  readonly tags: readonly string[];
  /** `skip` when the case or a suite is skipped, or when other nodes are `only`. */
  readonly status: "run" | "skip";
  /** Why it is skipped. */
  readonly skipReason?: string;
  /** True when the case or one of its suites is `only`. */
  readonly only: boolean;
  /** What it needs from the runner, its own and its suites'; absent when nothing. */
  readonly needs?: readonly string[];
  /** What the case does. */
  readonly body: CaseBody<TResources>;
}

/** Which cases to keep: by tag, or by title. */
export interface PlanFilter {
  /** Keep cases having at least one of these tags. */
  readonly tags?: readonly string[];
  /** Keep cases whose full title (`Products › create › …`) matches. */
  readonly grep?: RegExp;
}

/**
 * Flattens suites into cases in declaration order, resolving ids, tags, skip and only. Runner
 * adapters may map the tree to their own `describe` instead; this is for plain runs and tooling.
 */
export function planCases<TResources extends Resources>(
  nodes: PlanNode<TResources> | readonly PlanNode<TResources>[],
  filter: PlanFilter = {},
): PlannedCase<TResources>[] {
  const roots = Array.isArray(nodes) ? nodes : [nodes as PlanNode<TResources>];
  const out: PlannedCase<TResources>[] = [];
  const ids = new Set<string>();

  const visit = (
    node: PlanNode<TResources>,
    path: readonly string[],
    tags: readonly string[],
    skip: string | undefined,
    only: boolean,
    needs: readonly string[],
  ) => {
    const titlePath = [...path, node.title];
    const ownTags = [...new Set([...tags, ...(node.tags ?? [])])];
    const ownNeeds = [...new Set([...needs, ...(node.needs ?? [])])];
    const skipped =
      skip ?? (node.skip ? (typeof node.skip === "string" ? node.skip : "skipped") : undefined);
    const isOnly = only || node.only === true;
    if (node.kind === "spectarum.suite") {
      for (const child of node.children) {
        visit(child, titlePath, ownTags, skipped, isOnly, ownNeeds);
      }
      return;
    }
    const id = titlePath.map(slug).join("/");
    if (ids.has(id)) throw new TypeError(`Two cases share the id "${id}"; give one another title.`);
    ids.add(id);
    out.push({
      id,
      titlePath,
      tags: ownTags,
      status: skipped === undefined ? "run" : "skip",
      ...(skipped !== undefined && { skipReason: skipped }),
      only: isOnly,
      ...(ownNeeds.length > 0 && { needs: ownNeeds }),
      body: node.body,
    });
  };
  for (const root of roots) visit(root, [], [], undefined, false, []);

  const anyOnly = out.some((c) => c.only);
  return out
    .filter((c) => !filter.tags || c.tags.some((tag) => filter.tags?.includes(tag)))
    .filter((c) => !filter.grep || filter.grep.test(c.titlePath.join(" › ")))
    .map((c) =>
      anyOnly && !c.only && c.status === "run"
        ? { ...c, status: "skip" as const, skipReason: "another case is marked only" }
        : c,
    );
}
