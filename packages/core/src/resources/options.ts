import type { PermissionName, PlatformName } from "../config/register.js";
import type { HttpClient } from "../http/client.js";
import type { HttpResponse } from "../http/response.js";
import type { HttpMethod } from "../http/transport.js";
import type { InvalidCase } from "../plan/invalid.js";
import type { NegativeOptions } from "../plan/negative.js";
import type { CallAction } from "../session/session.js";
import type { CallOptions } from "./client.js";
import type { DependsOn } from "./dependency.js";
import type { Pagination } from "./pagination.js";
import type { StandardSchemaV1 } from "./standard-schema.js";

/** An operation a resource can have. */
export type Operation = "list" | "table" | "retrieve" | "create" | "update" | "patch" | "delete";

/** Every operation, in the order suites and reports list them. */
export const OPERATIONS: readonly Operation[] = [
  "create",
  "retrieve",
  "list",
  "table",
  "update",
  "patch",
  "delete",
];

/**
 * What a request needs: one permission, several when the API checks all of them, or
 * `{ anyOf: [...] }` when any one of them is enough.
 */
export type Permission =
  | PermissionName
  | readonly PermissionName[]
  | { readonly anyOf: readonly PermissionName[] };

/** What every operation can say. */
export interface OperationOptions {
  /**
   * The method and path, relative to the resource's path, for APIs that are not plain REST:
   * `"POST /create/"`, `"POST /:id/edit/"`. Defaults to REST: `POST /`, `GET /:id`, `PUT /:id`…
   */
  readonly endpoint?: EndpointSpec;
  /** What the user needs, for permission tests: `"staff.add"` or `["staff.add", "roles.view"]`. */
  readonly permission?: Permission;
  /**
   * What this operation needs, on top of the resource's `dependsOn`: a key here adds a field or
   * replaces the resource's, and `false` drops one. The `id` key is the record it works on:
   * `update: { dependsOn: { id: self.existing({ orCreate: true }), roleId: roles.existing() } }`.
   */
  readonly dependsOn?: DependsOn;
  /**
   * The slowest this operation may answer, in milliseconds (the request alone: no sign-in or
   * retries). A slower answer fails the call with a `SlowResponseError`, in every test that makes
   * it. Overrides the platform's `maxDurationMs`.
   */
  readonly maxDurationMs?: number;
  /**
   * Headers a successful response must have, checked on every call: a value to equal, a pattern
   * to match, `true` for present, `false` for absent (a header that leaks a server version).
   * Adds to the resource's own `responseHeaders`, a header here winning.
   *
   * @example
   * create: { responseHeaders: { location: /\/products\/\d+$/ } },
   */
  readonly responseHeaders?: ResponseHeaders;
}

/** What a response's headers must hold, by name (any case). */
export type ResponseHeaders = Readonly<
  Record<string, string | RegExp | boolean | ((value: string) => boolean)>
>;

/** What a delete can say. */
export interface DeleteOptions extends OperationOptions {
  /**
   * Lets its tests delete a record no test made: one an `id` function finds, or picks with
   * `existing()`. Off by default: deleting someone's data is rarely what a test means.
   */
  readonly allowDelete?: boolean;
  /**
   * The API keeps deleted records, marked as deleted. Its delete test then also checks that the
   * record left the table (or list), and, with `includeDeleted`, that the table still shows it
   * when asked: `soft: { includeDeleted: { include_deleted: true } }`. Both look for the record
   * by its first `search` field.
   */
  readonly soft?: boolean | SoftDelete;
}

/** How a soft-deleted record is still found. */
export interface SoftDelete {
  /** The query that asks the table (or list) for deleted records too. */
  readonly includeDeleted?: Readonly<Record<string, string | number | boolean>>;
}

/** What a create can say. */
export interface CreateOptions extends WriteOptions {
  /**
   * The API takes an idempotency key, so a create sent twice makes one record. `true` sends it
   * in `Idempotency-Key`. Its suite then checks that a replay with the same key answers with the
   * same record, and with `conflict`, that the same key with another body is refused with it.
   */
  readonly idempotency?: boolean | IdempotencyOptions;
}

/** The idempotency key's header, and what reusing it with another body answers. */
export interface IdempotencyOptions {
  /** Defaults to `Idempotency-Key`. */
  readonly header?: string;
  /** What reusing a key with a different body answers, e.g. `[409, 422]`; unchecked when left out. */
  readonly conflict?: number | readonly number[];
}

/** An operation that returns a record (or rows of them). */
export interface ReadOptions extends OperationOptions {
  /**
   * What a successful response holds, after the platform's response shaping: checked on every
   * call, and the type of what the call returns. Defaults to `retrieve`'s.
   */
  readonly response?: StandardSchemaV1;
  /**
   * Fails a successful response that has a field `response` does not describe, at any depth,
   * instead of letting it through: for APIs that must not leak fields (a password hash, an
   * internal id). A schema that allows extra fields (`z.looseObject`) still allows them. Defaults
   * to the resource's `strict`.
   */
  readonly strict?: boolean;
}

/** An operation that sends a body: create, update, patch. */
export interface WriteOptions extends ReadOptions {
  /**
   * What the API accepts. Payloads are generated from it, and invalid cases come from its rules.
   * `update` defaults to `create`'s, `patch` to `update`'s.
   */
  readonly body?: StandardSchemaV1;
  /**
   * One valid payload for this write, when it differs from the resource's `sample`: an update
   * that takes other fields than create, e.g. `patch: { sample: () => ({ nickname: "Sam" }) }`.
   * Without it, update and patch use the resource's `sample`, keeping only the fields their
   * `body` takes.
   */
  readonly sample?: (context: SampleContext) => Readonly<Record<string, unknown>>;
  /**
   * Requests the API must reject, besides the generated ones (see `negative`). A case with the
   * title of a generated one replaces it, e.g. to expect a status or an exact message.
   */
  readonly invalid?: readonly InvalidCase[];
  /**
   * The invalid cases generated for this write, one per rule of `body` (required, lengths,
   * ranges, enums, formats, patterns), plus `rejects duplicate X` for each field marked
   * `.meta({ unique: true })` and `rejects unknown X` for each field `dependsOn` fills.
   * On for create, and for update and patch when they state their own `body`; without one they
   * share create's rules and its cases. Options narrow them or add to every expectation:
   * `{ except: ["avatar"], expect: { status: 422 } }`; `false` turns them off.
   */
  readonly negative?: boolean | NegativeOptions;
}

/** How a list filter matches, and so how it is checked. */
export type FilterKind =
  /** `?status=draft`: every row has that value. */
  | "exact"
  /** Each value in the response schema's enum (or `values`) in turn. */
  | "choices"
  /** `true`, then `false`. */
  | "boolean"
  /** An id of a related record: the fresh record's. */
  | "id"
  /** `?price__gte=` and `?price__lte=` around the fresh record's value. */
  | "range"
  /** As `range`, for dates and times. */
  | "date-range"
  /** Part of the fresh record's value; every row contains it, ignoring case. */
  | "contains";

/** A filter with options: its kind, the field it filters on, and its values or range parameters. */
export interface FilterOptions {
  /** What kind of filter it is. */
  readonly kind: FilterKind;
  /** The record field it filters on, when it differs from the parameter: `role_id` → `roleId`. */
  readonly field?: string;
  /** For `choices`: the values to try. Defaults to the response schema's enum. */
  readonly values?: readonly (string | number | boolean)[];
  /** For ranges: the parameter names. Default `<param>__gte` and `<param>__lte`. */
  readonly min?: string;
  /** For ranges: the upper bound's parameter name. */
  readonly max?: string;
  /**
   * For `date-range`: the parameters take a day (`2026-01-31`), not a timestamp, so the
   * record's own value is sent as its day.
   */
  readonly day?: boolean;
}

/** A filter by its kind, or with options. */
export type FilterSpec = FilterKind | FilterOptions;

/** Query parameter names, when the API's differ from these defaults. */
export interface ListParams {
  /** Defaults to `search`. */
  readonly search?: string;
  /** The field to order by. Defaults to `ordering`, with a leading `-` for descending. */
  readonly ordering?: string;
  /**
   * For APIs that send the direction apart from the field: `sortBy=name&order=desc` is
   * `{ ordering: "sortBy", direction: "order" }`. Without it, descending is `-name`.
   */
  readonly direction?: string;
  /** The direction's two values, ascending then descending. Defaults to `["asc", "desc"]`. */
  readonly directions?: readonly [ascending: string, descending: string];
  /**
   * Filter parameters built from the field and an operator, for APIs such as
   * `filter[status][eq]=active`: `"filter[{field}][{op}]"`. Filters are then keyed by field
   * (`filters: { status: "choices" }`). Operators come from the filter's kind; see `operators`.
   */
  readonly filter?: string;
  /**
   * The operator `{op}` stands for, by filter kind, when the API's differ from these: `eq` for
   * `exact`, `choices`, `boolean` and `id`; `ilike` for `contains`; `gte` and `lte` for a
   * range's `min` and `max`.
   */
  readonly operators?: Readonly<Partial<Record<FilterKind | "min" | "max", string>>>;
  /** Defaults to `page`. */
  readonly page?: string;
  /** Defaults to `page_size`. */
  readonly pageSize?: string;
  /** For `pagination: "offset"`. Defaults to `offset`. */
  readonly offset?: string;
  /** The page size of `"offset"` and `"cursor"` pagination. Defaults to `limit`. */
  readonly limit?: string;
  /** For `pagination: "cursor"`. Defaults to `cursor`. */
  readonly cursor?: string;
}

/**
 * Where a list's meta document is and how to read it, for any format: an `OPTIONS` route, or a
 * shape other than `{ search, ordering, filters, default_ordering }`.
 *
 * @example
 * meta: {
 *   endpoint: "OPTIONS /",
 *   read: (body) => ({
 *     ordering: body.sortFields,
 *     filters: Object.fromEntries(body.filters.map((f) => [f.field, { choices: f.values }])),
 *   }),
 * }
 */
export interface MetaSource {
  /** Method and path relative to the resource: `"OPTIONS /"`, `"GET /meta"`. */
  readonly endpoint: EndpointSpec;
  /** Turns the response body into what the list can do. Defaults to the built-in reading. */
  readonly read?: (body: unknown) => ListMeta;
}

/** What a list's meta document says it can do. */
export interface ListMeta {
  /** Fields the search looks in. */
  readonly search?: readonly string[] | undefined;
  /** Fields it can be ordered by. */
  readonly ordering?: readonly string[] | undefined;
  /** By field or parameter: a filter with `choices` is checked with each, a `boolean` one both ways. */
  readonly filters?:
    | Readonly<
        Record<
          string,
          { readonly type?: string | undefined; readonly choices?: readonly string[] | undefined }
        >
      >
    | undefined;
  /** The order without an `ordering` parameter. */
  readonly defaultOrdering?: string | undefined;
}

/**
 * What a list or a table can search, filter, sort and page. Each one stated is tested; a suite
 * picks among those checks with `checks` and `except`.
 */
export interface ListFeatures {
  /** Fields the `search` parameter looks in: `["name", "email"]`. */
  readonly search?: readonly string[];
  /** Filters by query parameter: `{ status: "choices", role_id: { kind: "id", field: "roleId" } }`. */
  readonly filters?: Readonly<Record<string, FilterSpec>>;
  /** Fields it can be ordered by, each checked both ways: `["name", "created_at"]`. */
  readonly ordering?: readonly string[];
  /** The order without an `ordering` parameter: `"-created_at"`. */
  readonly defaultOrdering?: string;
  /**
   * How it pages: `true` or `"page"` (`?page=2&page_size=20`), `"offset"` (`?offset=40&limit=20`),
   * `"cursor"` (`?cursor=…&limit=20`, the next cursor read from each response), or options that
   * say where the next page, the previous page and the total are, which are then checked:
   * `{ style: "cursor", next: "meta.next", total: "meta.total" }`.
   */
  readonly pagination?: Pagination;
  /** The query parameter names it uses, when they differ from the defaults. */
  readonly params?: ListParams;
  /**
   * A document describing the search, filter and ordering fields, relative to the resource:
   * `"/meta"` (read with GET). Its fields are checked as if they were stated here. For another
   * method or format, a `MetaSource`: `{ endpoint: "OPTIONS /", read: (body) => ({ … }) }`.
   */
  readonly meta?: string | MetaSource;
  /**
   * Checks that it rejects what it cannot do: ordering by an unknown field, a filter value of
   * the wrong type, a page past the end. Off by default, since many APIs ignore them instead.
   */
  readonly rejects?: boolean | { readonly status?: number | readonly number[] };
}

/**
 * The lighter list: records with few fields (`id`, `name`, `photo`). What dropdowns call, and
 * what `existing()` picks dependencies from. Most have no search or pages; one that has them
 * states them as a table does, and they are tested the same way.
 */
export interface ListOptions extends ReadOptions, ListFeatures {
  /** One item, when it differs from a retrieved record: `z.object({ id, name })`. */
  readonly response?: StandardSchemaV1;
  /**
   * Where the rows are in the response, after shaping: a key or a dotted path (`"data.results"`),
   * or a function. Defaults to the body when it is an array.
   */
  readonly items?: string | ((body: unknown) => unknown);
}

/** The main data table: its rows, and what it can search, filter, sort and page. */
export interface TableOptions extends ListOptions {
  /** A row of the table, when it differs from a retrieved record. */
  readonly response?: StandardSchemaV1;
}

/** Where a record's version is, and what a change to an old one answers. */
export interface VersionedOptions {
  /** The record's field that holds it, such as `version` or `updatedAt`. Defaults to the `ETag`. */
  readonly field?: string;
  /** What a change to an old version answers. Defaults to 412, and with `field` to 409 or 412. */
  readonly refused?: number | readonly number[];
}

/** What `defineResource` takes: where the resource lives, its operations, and what its records need. */
export interface ResourceDefinition {
  /** A platform from the config; typed when `Register` is augmented. */
  readonly platform: PlatformName;
  /**
   * Collection path relative to the platform prefix, e.g. `/products` or `/orders/:orderId/items`.
   * With a slash at its end (`/products/`), its records have one too: `/products/7/`.
   */
  readonly path: string;
  /**
   * The lighter list, `GET /list`: records with a few fields, for dropdowns and for picking existing
   * records. Elsewhere, give its `endpoint`: `"GET /all"`, or `"GET /"` when the collection is the
   * only list. It and the `table` at the same request is an error. It can state search, filters,
   * ordering and pages too, when it has them.
   */
  readonly list?: true | ListOptions;
  /**
   * The main data table: the collection, `GET /`. Its rows, and its search, filters, ordering
   * and pages, each tested.
   */
  readonly table?: true | TableOptions;
  /** One record: `GET /:id`. */
  readonly retrieve?: true | ReadOptions;
  /** `POST /`. */
  readonly create?: true | CreateOptions;
  /** `PUT /:id`. */
  readonly update?: true | WriteOptions;
  /** `PATCH /:id`. */
  readonly patch?: true | WriteOptions;
  /** `DELETE /:id`. */
  readonly delete?: true | DeleteOptions;
  /** Field holding a record's id. Defaults to `id`. */
  readonly idField?: string;
  /** Every operation's `strict`: fail a response with fields its schema does not describe. */
  readonly strict?: boolean;
  /** Headers every operation's successful response must have; see each operation's. */
  readonly responseHeaders?: ResponseHeaders;
  /**
   * Send create, update and patch bodies as multipart/form-data, for APIs that accept nothing
   * else. Bodies that hold a file are sent as multipart either way.
   */
  readonly multipart?: boolean;
  /**
   * The API refuses an update or patch made from an old version of the record, so two people who
   * edit it at once cannot overwrite each other. `true`: the version is the `ETag` header, sent
   * back in `If-Match`. `{ field: "version" }`: it is a field of the record, sent in the body; the
   * bodies generated for update and patch then hold the current one. Each of the two gets the case
   * "refuses a change to an old version".
   */
  readonly versioned?: boolean | VersionedOptions;
  /**
   * One valid create payload. Use `unique()` for fields with unique constraints so parallel
   * workers never collide. Fields filled by `dependsOn` can be left out. Without it, payloads
   * are generated from `create.body` (with `data` in the config).
   */
  readonly sample?: (context: SampleContext) => Readonly<Record<string, unknown>>;
  /**
   * What every operation needs: each key is a blank to fill. A map, keyed by the field
   * (`{ categoryId: categories }` creates a category and sends its id as `categoryId`), or a
   * function for anything a map cannot say, returning the fields to set:
   *
   * @example
   * dependsOn: async ({ create }) => {
   *   const category = await create(categories);
   *   const sub = await create(subcategories, { parentId: category.id });
   *   return { categoryId: sub.id };
   * }
   *
   * A key that is a path parameter (`/orders/:orderId/items`) fills the path. The `id` key is
   * the record retrieve, update, patch, delete and actions work on (default: a new one, made by
   * `create`). An operation's own `dependsOn` adds to this one. A key is filled only for the
   * operations that use it (their path or body). Records made here are cleaned up with the test.
   */
  readonly dependsOn?: DependsOn;
  /**
   * How to remove a record after a test when there is no `delete` operation, or deleting is not
   * how it is removed (archive, soft delete). Return the response to have its status judged.
   * `false` keeps its records: they are reported as `kept`, not left behind. Records it depends
   * on are still deleted, if the API lets them go.
   *
   * @example
   * cleanup: async ({ id, call }) => {
   *   await call("refund", { id }); // a paid order must be refunded first
   *   return call("remove", { id });
   * }
   */
  readonly cleanup?: false | ((context: CleanupContext) => Promise<unknown>);
}

/** An HTTP method and a path relative to the resource, e.g. `"POST /:id/edit/"`. */
export type EndpointSpec = `${HttpMethod} /${string}`;

/** What a resource's `cleanup` receives: the record to remove, and ways to call the API. */
export interface CleanupContext {
  /** The created record's id. */
  readonly id: string | number;
  /** The created record, as the create response returned it. */
  readonly record: unknown;
  /** The platform's client; paths are relative to its prefix. */
  readonly http: HttpClient;
  /**
   * Another platform's client: `platform("admin").delete(`/orders/${id}`)`, when a customer places
   * an order and only the staff may delete it.
   */
  readonly platform: (name: string) => HttpClient;
  /**
   * Calls an action, e.g. a refund before deleting a paid order. Name an action of this
   * resource, `call("refund", { id })`, so the resource needs no import of its actions file;
   * or pass the action itself. Its response is returned whatever the status, so a step that
   * does not apply (refunding an order that was never paid) does not stop the cleanup.
   */
  readonly call: CleanupCall;
}

/** `call` in a cleanup: an action, or the name of one of the resource's actions. */
export type CleanupCall = CallAction &
  ((
    action: string,
    input?: Readonly<Record<string, unknown>>,
    options?: CallOptions,
  ) => Promise<HttpResponse>);

/** One operation of a resource, with its defaults filled in. */
export interface OperationSpec {
  /** The request's method. */
  readonly method: HttpMethod;
  /** Relative to the resource's path; `""` is the collection itself. */
  readonly path: string;
  /** What the request accepts, as a schema. */
  readonly body?: StandardSchemaV1;
  /** What a successful answer looks like, as a schema. */
  readonly response?: StandardSchemaV1;
  /** What a user needs to call it. */
  readonly permission?: readonly string[];
  /** `"any"` when one of `permission` is enough (`{ anyOf }`); otherwise all are needed. */
  readonly permissionMode?: "all" | "any";
  /** What was written for it, `{}` for `true`. */
  readonly options: CreateOptions & TableOptions & DeleteOptions;
}

/** What a `sample` function receives. */
export interface SampleContext {
  /** A value unique across the run and its workers, e.g. `unique("lamp")`. */
  unique(label?: string): string;
}
