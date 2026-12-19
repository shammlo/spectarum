import type { PlatformName } from "../config/register.js";
import type { HttpClient } from "../http/client.js";
import type { CallAction } from "../session/session.js";
import type { ResourceDefinition } from "./options.js";
import type { ItemInputOf, ItemOfDefinition, Resource } from "./resource.js";

/** Resolves dependencies in code: create or pick records, return the fields to set. */
export type DependsOnFunction = (context: DependsOnContext) => Promise<Record<string, unknown>>;

/**
 * One key of a `dependsOn` map: where its value comes from.
 * - a resource (`categories`): a new record for each test, deleted after it.
 * - `categories.shared()`: one record per worker, reused by its tests.
 * - `categories.existing()`: a random record the API already has (`{ orCreate: true }` makes one
 *   when there is none).
 * - `self`, `self.existing()`: the same, for the resource being defined.
 * - a function returning the value; for `id`, the record (or its id).
 * - `false`: leave out a key the resource's `dependsOn` has, for one operation.
 */
export type DependencyValue = DependencySource | DependencyFunction | false;

/** Computes one key: `id: async ({ create, find }) => find(priceList, { productId: (await create(products)).id })`. */
export type DependencyFunction = (context: DependsOnContext) => Promise<unknown>;

/** A `dependsOn` map, or a function returning the fields to set. */
export type DependsOn = Readonly<Record<string, DependencyValue>> | DependsOnFunction;

/** What a `dependsOn` function receives: ways to make, find and call things. */
export interface DependsOnContext {
  /** Creates a record (with its own dependencies), cleaned up with the test. */
  create<TDef extends ResourceDefinition>(
    resource: Resource<TDef>,
    overrides?: Partial<ItemInputOf<TDef>> & Record<string, unknown>,
  ): Promise<ItemOfDefinition<TDef>>;
  /** Picks a random existing record, as `resource.existing()` does. */
  existing<TDef extends ResourceDefinition>(
    resource: Resource<TDef>,
    options?: ExistingOptions<ItemOfDefinition<TDef>>,
  ): Promise<ItemOfDefinition<TDef>>;
  /**
   * The row whose fields match `where`, made by a test or not; fails when there is none. For a
   * record another one brings with it: `find(priceList, { productId: product.id })`.
   */
  find<TDef extends ResourceDefinition>(
    resource: Resource<TDef>,
    where: Partial<ItemOfDefinition<TDef>> & Record<string, unknown>,
    options?: FindOptions,
  ): Promise<ItemOfDefinition<TDef>>;
  /** The same, on the resource being defined: `find(self, { productId: product.id })`. */
  find(
    resource: Self,
    where: Record<string, unknown>,
    options?: FindOptions,
  ): Promise<Record<string, unknown>>;
  /** A value unique across the run and its workers. */
  unique(label?: string): string;
  /** Calls an action, e.g. to publish what you created: `call(publish, { id: product.id })`. */
  readonly call: CallAction;
  /**
   * A platform's HTTP client, for steps no resource or action describes. Records made this way
   * are not tracked; prefer `create`.
   */
  http(platform: PlatformName): HttpClient;
}

/** A dependency given by a resource or one of its modes (see `DependencyValue`). */
export type DependencySource = Resource | DependencyRef;

/** A resource's `shared()` or `existing()`: how a dependency is provided. */
export type DependencyRef =
  | (RefBase & { readonly mode: "create" | "shared" })
  | (RefBase & { readonly mode: "existing"; readonly options: ExistingOptions });

interface RefBase {
  readonly kind: "spectarum.dependency";
  /** Absent for `self`: the resource the `dependsOn` belongs to. */
  readonly resource?: Resource;
}

/** Where `existing()` and `find()` read from. */
export interface FindOptions {
  /**
   * Where to pick from: the plain `list` (the default), or the `table`, whose rows have more
   * fields to match with `where`. With a `query`, the table is the default when there is one.
   */
  readonly from?: "list" | "table";
  /** Query parameters for the request, e.g. `{ search: "viewer", is_active: true }`. */
  readonly query?: Readonly<Record<string, string | number | boolean>>;
  /**
   * The parent of a nested resource (`/pricing-profiles/:profileId/details`): `{ profileId: 3 }`.
   * Defaults to what its `dependsOn` gives the path.
   */
  readonly params?: Readonly<Record<string, string | number>>;
}

/** What `existing()` takes: where to pick from, and what the record must hold. */
export interface ExistingOptions<TItem = Record<string, unknown>> extends FindOptions {
  /**
   * Fields the picked record must have, compared leniently (`"10.50"` matches `10.5`,
   * `ACTIVE` matches `active`).
   */
  readonly where?: Partial<TItem>;
  /** Create one (from its `sample`) when no record matches, instead of failing. */
  readonly orCreate?: boolean;
  /**
   * Lets a delete test delete a record it did not make, as `id` of `delete`. Off by default:
   * deleting someone's data is rarely what a test means.
   */
  readonly allowDelete?: boolean;
  /**
   * Picks even though a record a test made cannot be told apart from one the API had (the
   * resource's `sample` and body give it no `unique()` value). Only for a resource no test
   * creates while others pick it: otherwise a test can pick a record another is deleting.
   */
  readonly allowUnmarked?: boolean;
}

/** The resource being defined, in its own `dependsOn`: `id: self.existing({ orCreate: true })`. */
export type Self = DependencyRef & {
  existing(options?: ExistingOptions): DependencyRef;
};

export const ref = (
  resource: Resource | undefined,
  mode: string,
  options?: object,
): DependencyRef =>
  Object.freeze({
    kind: "spectarum.dependency" as const,
    ...(resource && { resource }),
    mode,
    ...(options && { options }),
  }) as DependencyRef;

/**
 * The resource whose `dependsOn` this is, which cannot name itself while it is being defined.
 * `self` alone creates one; `self.existing()` picks one.
 */
export const self: Self = Object.freeze({
  kind: "spectarum.dependency" as const,
  mode: "create" as const,
  existing: (options: ExistingOptions = {}) => ref(undefined, "existing", options),
});

export function isDependencyRef(value: unknown): value is DependencyRef {
  return (
    typeof value === "object" &&
    value !== null &&
    (value as { kind?: unknown }).kind === "spectarum.dependency"
  );
}
