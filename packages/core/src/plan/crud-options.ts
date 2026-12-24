import type { PermissionName } from "../config/register.js";
import type { ItemOf, RecordId } from "../resources/client.js";
import type { OPERATIONS, Resource, ResourceDefinition } from "../resources/resource.js";
import type { DependsOn, Overrides } from "../session/factory.js";
import type { Actor } from "../session/session.js";
import type { InvalidCase } from "./invalid.js";
import { NODE_KEYS } from "./keys.js";
import type { ListCases } from "./list.js";
import type { CaseContext, NodeOptions, PlanNode } from "./plan.js";
import type { AnyRecord } from "./shared.js";

/** One valid create case: the defaults with some fields or dependencies changed. */
export interface CreateCase<TDef extends ResourceDefinition> extends NodeOptions {
  /** The case's title. */
  readonly title: string;
  /** Your own test id, shown after the title. */
  readonly id?: string;
  /** Fields set on top of the sample, e.g. `{ price: 0 }`. */
  readonly data?: Overrides<TDef>;
  /** Added on top of the resource's and create's `dependsOn` for this case; `false` drops a key. */
  readonly dependsOn?: DependsOn;
}

/**
 * The requests an operation must reject. Defaults to the resource's: those its body's rules
 * imply, and its `invalid` list. A list here adds to them, and a case with the title of one of
 * them replaces it. `{ only: [...] }` runs those cases alone; `false` leaves them all out.
 */
export type InvalidSetting<TDef extends ResourceDefinition> =
  | false
  | readonly InvalidCase<TDef>[]
  | { readonly only: readonly InvalidCase<TDef>[] };

/** How `crudSuite` tests `create`: the happy paths, the requests it must reject, and your own checks. */
export interface CreateCases<TDef extends ResourceDefinition> extends NodeOptions {
  /**
   * Happy paths. Defaults to one case, "creates a record", from the resource's defaults;
   * `false` leaves it out.
   */
  readonly valid?: false | readonly CreateCase<TDef>[];
  /** The requests it must reject, besides those the body implies. */
  readonly invalid?: InvalidSetting<TDef>;
  /** Fields not compared with what was sent, e.g. ones the API normalizes: `["email"]`. */
  readonly ignore?: readonly string[];
  /** Your own checks once the record is created (and read back, when retrieve is declared). */
  readonly check?: AfterWrite<TDef>;
  /**
   * Added on top of the resource's and the operation's `dependsOn` for its invalid cases; `false`
   * drops a key. A function is layered under each case's own `dependsOn`.
   */
  readonly dependsOn?: DependsOn;
}

/**
 * Runs after a successful create, update or patch with the stored record (read back when the
 * resource can retrieve, else the response body) and the payload sent.
 */
export type AfterWrite<TDef extends ResourceDefinition> = (
  context: CaseContext,
  record: ItemOf<TDef>,
  sent: AnyRecord,
) => Promise<void> | void;

/** How `crudSuite` tests an operation on one record: the record it works on, and the 404 test. */
export interface TargetCases<_TDef extends ResourceDefinition> extends NodeOptions {
  /**
   * Added on top of the resource's and the operation's `dependsOn` for these tests; `false`
   * drops a key. `id` is the record they work on: `{ id: self.existing() }`.
   */
  readonly dependsOn?: DependsOn;
  /**
   * "answers 404 for a missing record": the operation sent with an id no record has. On by
   * default; `false` leaves it out, an object changes the id or the status.
   */
  readonly notFound?: false | NotFoundCase;
}

/** The 404 test's id and the status it expects. */
export interface NotFoundCase extends NodeOptions {
  /**
   * An id no record has. Defaults to `UNKNOWN_UUID` when the `retrieve` response's id is a UUID
   * (`z.uuid()`), else to the largest 32-bit integer.
   */
  readonly id?: RecordId;
  /** Defaults to 404. */
  readonly status?: number | readonly number[];
}

/** How `crudSuite` tests `update` or `patch`: what to send, the requests it must reject, and your own checks. */
export interface ChangeCases<TDef extends ResourceDefinition> extends TargetCases<TDef> {
  /**
   * What to send. Defaults to a freshly built payload (new sample, new dependencies), so
   * every field changes. A function receives the target record.
   */
  readonly change?:
    | Overrides<TDef>
    | ((context: CaseContext, record: ItemOf<TDef>) => Promise<AnyRecord> | AnyRecord);
  /** `false` leaves the happy path out. */
  readonly valid?: false;
  /** Each works on its own `target`. */
  readonly invalid?: InvalidSetting<TDef>;
  /** Fields not compared with what was sent, e.g. ones the API normalizes: `["email"]`. */
  readonly ignore?: readonly string[];
  /** Your own checks once the record is changed (and read back, when retrieve is declared). */
  readonly check?: AfterWrite<TDef>;
}

/** How `crudSuite` tests `delete`. */
export interface DeleteCases<TDef extends ResourceDefinition> extends TargetCases<TDef> {
  /** Lets this suite's delete test delete a record no test made, as on the resource's `delete`. */
  readonly allowDelete?: boolean;
  /** What retrieving a deleted record answers. Defaults to `[404, 410]`. */
  readonly gone?: number | readonly number[];
}

/** A test of a whole flow on one record, e.g. an order paid, shipped and refunded. */
export type Flow<TDef extends ResourceDefinition> =
  | ((context: CaseContext, record: ItemOf<TDef>) => Promise<void> | void)
  | (NodeOptions & {
      /** What it needs; `id` is the record it works on (default: a new one). */
      readonly dependsOn?: DependsOn;
      readonly run: (context: CaseContext, record: ItemOf<TDef>) => Promise<void> | void;
    });

/** An action of this resource, as `defineAction` returns it. */
export interface ActionOf<TDef extends ResourceDefinition> {
  /** Marks an action. */
  readonly kind: "spectarum.action";
  /** The action's name. */
  readonly name: string;
  /** The resource the action belongs to. */
  readonly resource: Resource<TDef>;
}

/**
 * What to test. Every operation the resource has gets cases unless set to `false`: its happy
 * path, the requests it must reject and, for one record, an id that does not exist. An object
 * configures the operation; see each type.
 */
export interface CrudSuiteOptions<TDef extends ResourceDefinition> extends NodeOptions {
  /** Defaults to the resource's name, e.g. `products`. */
  readonly title?: string;
  /** `false` leaves create out; an object changes its tests. */
  readonly create?: boolean | CreateCases<TDef>;
  /** `false` leaves retrieve out; an object changes its tests. */
  readonly retrieve?: boolean | TargetCases<TDef>;
  /** The lighter list: "includes the record", then what it states it can do. */
  readonly list?: boolean | ListCases<TDef>;
  /** The data table: "includes the record", then its search, filters, ordering and pages. */
  readonly table?: boolean | ListCases<TDef>;
  /** `false` leaves update out; an object changes its tests. */
  readonly update?: boolean | ChangeCases<TDef>;
  /** `false` leaves patch out; an object changes its tests. */
  readonly patch?: boolean | ChangeCases<TDef>;
  /** `false` leaves delete out; an object changes its tests. */
  readonly delete?: boolean | DeleteCases<TDef>;
  /**
   * Actions to test, from `defineAction`: each runs its own tests and the requests it must
   * reject, and joins the permission and unauthenticated tests.
   */
  readonly actions?: readonly ActionOf<TDef>[];
  /**
   * Checks requests without credentials are rejected (401): `true` for each operation and
   * action in this suite, or pick them and the status.
   */
  readonly unauthenticated?: boolean | UnauthenticatedCases;
  /**
   * Checks the API answers a browser's CORS preflight from `origin` for each operation in the
   * suite: the origin, method and request headers allowed (and credentials, with
   * `credentials: true`). `refuses` names an origin that must not be allowed.
   */
  readonly cors?: CorsCases;
  /**
   * Permission tests from each operation's and action's `permission` (needs `access` in the
   * config): "allowed with only what it needs" and "denied without P" for each P it needs.
   * `true` covers the operations and actions in this suite that state a permission.
   */
  readonly permissions?: boolean | PermissionOptions;
  /**
   * Checks a user cannot reach another user's record (needs `access` in the config): one makes a
   * record, another with the same permissions tries each operation and action on it, and must be
   * refused (403 or 404) and not find it in the lists. For records that belong to whoever made
   * them. `true` covers the suite's operations and actions, or pick them and who the users are.
   */
  readonly ownership?: boolean | OwnershipCases<TDef>;
  /**
   * Checks a request cannot set a field that is not its to set, such as `role`, `createdAt` or
   * `ownerId`. Each field the response schema has and the body does not is added to a valid
   * create, update and patch, which must refuse it or leave the field alone.
   */
  readonly protectedFields?: boolean | ProtectedFieldCases<TDef>;
  /**
   * Checks the API accepts what its schema's limits allow: a `max(100)` name of exactly 100
   * characters, a `min(0)` price of 0. The invalid cases only show that one past a limit is
   * refused. The value must also be stored as it was sent, not cut short.
   */
  readonly boundaries?: boolean | BoundaryCases;
  /**
   * For fixed accounts (`access.personas`): the status each operation or action answers per
   * persona, e.g. `{ viewer: { list: 200, create: 403, publish: 403 } }`.
   */
  readonly personas?: Readonly<
    Record<string, Readonly<Record<string, number | readonly number[]>>>
  >;
  /** Tests of whole flows by title; each gets a record (`dependsOn: { id }`, default a new one). */
  readonly flows?: Readonly<Record<string, Flow<TDef>>>;
  /** Any other cases or suites, added at the end. */
  readonly cases?: readonly PlanNode[];
}

/** Which operations get permission tests, and what a refused request answers. */
export interface PermissionOptions extends NodeOptions {
  /** Operations and actions to test, by name: `["create", "delete", "publish"]`. */
  readonly operations?: readonly string[];
  /** What a request without a permission answers. Defaults to 403. */
  readonly denied?: number | readonly number[];
}

/**
 * Who owns the record, who must not reach it, and what a refusal answers. Both users default to
 * provisioned ones with the same permissions, so only owning the record tells them apart.
 */
export interface OwnershipCases<TDef extends ResourceDefinition = ResourceDefinition>
  extends NodeOptions {
  /** Operations and actions on a record, by name. Defaults to every one in the suite but create. */
  readonly operations?: readonly string[];
  /**
   * Who makes the record: a persona's name, or the permissions of a provisioned user. Defaults
   * to a user with every permission the resource's operations state.
   */
  readonly owner?: string | readonly PermissionName[];
  /**
   * Who must not reach it, the same way. Defaults to another user with the same permissions. For
   * records shared inside a team or a tenant, give a persona from outside it.
   */
  readonly other?: string | readonly PermissionName[];
  /** What the other user's request answers. Defaults to `[403, 404]`. */
  readonly denied?: number | readonly number[];
  /**
   * Makes the record when creating it as the owner is not enough, such as one an admin assigns:
   * `record: async ({ create }, owner) => create(tasks, { assigneeId: … })`. Return the record.
   */
  readonly record?: (
    context: CaseContext,
    owner: Actor,
  ) => Promise<ItemOf<TDef> | Readonly<AnyRecord>> | ItemOf<TDef> | Readonly<AnyRecord>;
}

/** The fields a request must not set, and who tries to. */
export interface ProtectedFieldCases<TDef extends ResourceDefinition = ResourceDefinition>
  extends NodeOptions {
  /** Which writes to try, of `create`, `update` and `patch`. Defaults to those in the suite. */
  readonly operations?: readonly ("create" | "update" | "patch")[];
  /**
   * Fields to try besides those the response schema has and the body does not, or values to try
   * instead of the made-up ones: `{ role: "admin", ownerId: async ({ create }) => … }`.
   */
  readonly fields?: Readonly<Record<string, unknown>>;
  /** Fields of the response a request may set though its body's schema does not say so. */
  readonly except?: readonly string[];
  /**
   * Who sends the requests: a persona's name or a list of permissions. Defaults to the platform's
   * own account; name a lesser one when that account may set the fields.
   */
  readonly as?: string | readonly PermissionName[];
  /** What a refusal answers. Defaults to `[400, 403, 409, 422]`. */
  readonly refused?: number | readonly number[];
  /**
   * Reads fields no response of the resource shows, such as `isAdmin`, from somewhere that does.
   * Return them; they are added to the record.
   */
  readonly read?: (
    context: CaseContext,
    record: ItemOf<TDef>,
  ) => Promise<Readonly<AnyRecord>> | Readonly<AnyRecord>;
}

/** Which limits must be accepted. */
export interface BoundaryCases extends NodeOptions {
  /** Which writes to try, of `create`, `update` and `patch`. Defaults to those with their own body. */
  readonly operations?: readonly ("create" | "update" | "patch")[];
  /** Only these fields; a nested one by its path, `"address.city"`. */
  readonly fields?: readonly string[];
  /** Every field but these: one whose limit depends on another field, say. */
  readonly except?: readonly string[];
}

/** The CORS checks: the web app's origin, and what its requests must be allowed. */
export interface CorsCases extends NodeOptions {
  /** The web app's origin: `"https://admin.example.com"`. */
  readonly origin: string;
  /** Operations, by name. Defaults to those in the suite. */
  readonly operations?: readonly string[];
  /** Requests carry cookies or credentials: `*` no longer counts as allowed. */
  readonly credentials?: boolean;
  /** Request headers the app sends, checked as allowed. Defaults to authorization and content-type. */
  readonly headers?: readonly string[];
  /** An origin that must not be allowed: `"https://evil.example"`. */
  readonly refuses?: string;
}

/** Which operations are checked without credentials, and the status they must answer. */
export interface UnauthenticatedCases extends NodeOptions {
  /** Operations and actions, by name. Defaults to those in the suite. */
  readonly operations?: readonly string[];
  /** Defaults to 401. */
  readonly status?: number | readonly number[];
}

/**
 * Cases for every operation of the resource (but those set to `false`) and the actions given,
 * as a suite any runner can run. Each operation's happy path starts from the resource's
 * defaults (`sample` + `dependsOn`), and the requests it must reject come from the resource.
 * Everything a case creates is cleaned up.
 *
 * @example
 * export default crudSuite(staff, {
 *   update: { change: { name: "Renamed" } },
 *   actions: [changePassword, assignRole, changeStatus],
 *   permissions: true,
 *   unauthenticated: true,
 * });
 */
type AnySuite = CrudSuiteOptions<ResourceDefinition>;

export const SUITE_KEYS = {
  ...NODE_KEYS,
  title: 1,
  create: 1,
  retrieve: 1,
  list: 1,
  table: 1,
  update: 1,
  patch: 1,
  delete: 1,
  actions: 1,
  unauthenticated: 1,
  cors: 1,
  permissions: 1,
  ownership: 1,
  protectedFields: 1,
  boundaries: 1,
  personas: 1,
  flows: 1,
  cases: 1,
} satisfies Record<keyof AnySuite, unknown>;

export const FLOW_KEYS = { ...NODE_KEYS, dependsOn: 1, run: 1 } satisfies Record<
  keyof Exclude<Flow<ResourceDefinition>, (...args: never[]) => unknown>,
  unknown
>;

const TARGET_KEYS = { ...NODE_KEYS, dependsOn: 1, notFound: 1 } satisfies Record<
  keyof TargetCases<ResourceDefinition>,
  unknown
>;

const CHANGE_KEYS = {
  ...TARGET_KEYS,
  change: 1,
  valid: 1,
  invalid: 1,
  ignore: 1,
  check: 1,
} satisfies Record<keyof ChangeCases<ResourceDefinition>, unknown>;

const LIST_KEYS = {
  ...NODE_KEYS,
  dependsOn: 1,
  checks: 1,
  except: 1,
  query: 1,
  valid: 1,
} satisfies Record<keyof ListCases<ResourceDefinition>, unknown>;

/** The keys each operation's options take. */
export const OPERATION_KEYS: Readonly<
  Record<(typeof OPERATIONS)[number], Readonly<Record<string, unknown>>>
> = {
  create: {
    ...NODE_KEYS,
    dependsOn: 1,
    valid: 1,
    invalid: 1,
    ignore: 1,
    check: 1,
  } satisfies Record<keyof CreateCases<ResourceDefinition>, unknown>,
  retrieve: TARGET_KEYS,
  list: LIST_KEYS,
  table: LIST_KEYS,
  update: CHANGE_KEYS,
  patch: CHANGE_KEYS,
  delete: { ...TARGET_KEYS, allowDelete: 1, gone: 1 } satisfies Record<
    keyof DeleteCases<ResourceDefinition>,
    unknown
  >,
};

/** What the data table can do is said once, on the resource; a suite only picks checks. */
export const TABLE_HINTS = Object.fromEntries(
  ["search", "filters", "ordering", "defaultOrdering", "pagination", "params", "rejects"].map(
    (key) => [
      key,
      'what a list or table can do is declared on the resource (`table: { search: ["name"] }`); a suite picks its checks with `checks` and `except`',
    ],
  ),
);
