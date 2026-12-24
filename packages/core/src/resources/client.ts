import type { ResolvedConfig } from "../config/config.js";
import { extraFields, jsonSchemaOf } from "../data/schema.js";
import type { AuthStrategy } from "../http/auth.js";
import { HttpClient, type RequestOptions } from "../http/client.js";
import { HttpStatusError } from "../http/errors.js";
import type { HttpResponse } from "../http/response.js";
import type { Transport } from "../http/transport.js";
import { holdsMarkedValue } from "../run/run-context.js";
import type { Secret } from "../secrets/secret.js";
import type { LatencyRecorder } from "../session/latency.js";
import type { CleanupLedger } from "../session/ledger.js";
import { valueAt } from "../util/value-at.js";
import {
  type Action,
  type ActionArgs,
  type ActionEndpoint,
  type ActionResponse,
  actionNamed,
  sendAction,
} from "./action.js";
import { SchemaValidationError, SlowResponseError } from "./errors.js";
import { fillPath, joinPath, type PathParams, type PathParamValue } from "./path.js";
import {
  type CleanupCall,
  type CreateBodyOf,
  endpointOf,
  type Operation,
  type PatchBodyOf,
  type RecordSchemaOf,
  type Resource,
  type ResourceDefinition,
  type RowSchemaOf,
  type TableRowSchemaOf,
  type UpdateBodyOf,
} from "./resource.js";
import { headerProblems, ResponseHeaderError } from "./response-headers.js";
import type { StandardSchemaV1 } from "./standard-schema.js";

type AnyRecord = Record<string, unknown>;
/** The empty object type (`{}` is too loose for lint). */
type Empty = Record<never, never>;
type Output<S, Fallback> = S extends StandardSchemaV1 ? StandardSchemaV1.InferOutput<S> : Fallback;
type Input<S, Fallback> = S extends StandardSchemaV1 ? StandardSchemaV1.InferInput<S> : Fallback;

/** A record of this resource, typed from `retrieve`'s response (else `create`'s, `update`'s). */
export type ItemOf<TDef> = Output<RecordSchemaOf<TDef>, AnyRecord>;
/** An item of its plain list, typed from `list`'s response, else a record's. */
export type RowOf<TDef> = Output<RowSchemaOf<TDef>, AnyRecord>;
/** A row of its data table, typed from `table`'s response, else a record's. */
export type TableRowOf<TDef> = Output<TableRowSchemaOf<TDef>, AnyRecord>;
/** What `create` takes, typed from `create`'s body. */
export type CreateInputOf<TDef> = Input<CreateBodyOf<TDef>, AnyRecord>;
/** What `update` takes, typed from its body, else `create`'s. */
export type UpdateInputOf<TDef> = Input<UpdateBodyOf<TDef>, AnyRecord>;
/** What `patch` takes: part of its body, else of `update`'s. */
export type PatchInputOf<TDef> = Partial<Input<PatchBodyOf<TDef>, AnyRecord>>;

/** A record's id. */
export type RecordId = string | number;
/** One call's options: query, headers, and the statuses to expect. */
export type CallOptions = Omit<RequestOptions, "body">;

interface CrudMethods<TDef> {
  /** The plain list: every record, few fields. */
  list(options?: CallOptions): Promise<HttpResponse<RowOf<TDef>[]>>;
  /** One page of the data table: `table({ query: { search: "ada", page: 2 } })`. */
  table(options?: CallOptions): Promise<HttpResponse<TableRowOf<TDef>[]>>;
  retrieve(id: RecordId, options?: CallOptions): Promise<HttpResponse<ItemOf<TDef>>>;
  create(body: CreateInputOf<TDef>, options?: CallOptions): Promise<HttpResponse<ItemOf<TDef>>>;
  update(
    id: RecordId,
    body: UpdateInputOf<TDef>,
    options?: CallOptions,
  ): Promise<HttpResponse<ItemOf<TDef>>>;
  patch(
    id: RecordId,
    body: PatchInputOf<TDef>,
    options?: CallOptions,
  ): Promise<HttpResponse<ItemOf<TDef>>>;
  delete(id: RecordId, options?: CallOptions): Promise<HttpResponse<unknown>>;
}

/** The operations a definition names: `list: true` and `delete: {…}` → `"list" | "delete"`. */
type OperationsOf<TDef> = Extract<
  {
    [K in keyof TDef]-?: TDef[K] extends undefined | false ? never : K;
  }[keyof TDef],
  Operation
>;

type ScopeMethod<TDef extends ResourceDefinition> =
  Empty extends PathParams<TDef["path"]>
    ? Empty
    : {
        /** Fills the resource path's parameters: `api.orderItems.scope({ orderId: 5 }).list()`. */
        scope(params: PathParams<TDef["path"]>): ResourceClient<TDef>;
      };

/** Typed methods for one resource: only the operations it names. */
export type ResourceClient<TDef extends ResourceDefinition> = Pick<
  CrudMethods<TDef>,
  OperationsOf<TDef>
> &
  ScopeMethod<TDef> & {
    readonly definition: Resource<TDef>;
    /** The platform client, for requests the resource does not describe. */
    readonly http: HttpClient;
    /**
     * The id of the record a response describes: the body's id field, then the raw body
     * (`id`, `data.id`), then the `x-content-id` or `location` header.
     */
    idOf(response: HttpResponse): RecordId | undefined;
    /**
     * Puts a record created some other way (by a form in a browser, say) on this client's
     * cleanup ledger, so it is deleted like one the client created. `record` is the created
     * body, for a resource's own `cleanup`.
     */
    adopt(id: RecordId, record?: unknown): void;
  };

/** The typed client: one entry per resource (`api.products`), plus `platform()` and `call()`. */
export type TypedClient<TResources extends Readonly<Record<string, Resource>>> = {
  readonly [K in keyof TResources]: TResources[K] extends Resource<infer TDef>
    ? ResourceClient<TDef>
    : never;
} & {
  /** The HTTP client for a platform, shared by every resource on it. */
  platform(name: string): HttpClient;
  /**
   * Calls an action of any resource: its path parameters (`id`) and its body, typed from its
   * definition: `api.call(publish, { id: 7 }, { expect: 200 })`.
   */
  call<TDef extends ResourceDefinition, TSpec extends ActionEndpoint>(
    action: Action<TDef, TSpec>,
    ...args: ActionArgs<TDef, TSpec>
  ): Promise<HttpResponse<ActionResponse<TSpec>>>;
};

/** What `createClient` takes. */
export interface CreateClientOptions {
  /** Defaults to `fetchTransport()`. Runner adapters pass their own. */
  readonly transport?: Transport;
  /**
   * Validates successful response bodies against the resources' schemas and throws
   * `SchemaValidationError` on mismatch. Defaults to `true` (when schemas exist).
   */
  readonly validate?: boolean;
  /**
   * Records every successful `create` here so it can be deleted after the test, and takes
   * records off again when `delete` removes them. Sessions set this for you.
   */
  readonly ledger?: CleanupLedger;
  /** Per platform, credentials to use instead of the config's, e.g. a provisioned user's. */
  readonly auth?: Readonly<Record<string, AuthStrategy>>;
  /**
   * The client that deletes tracked records. Defaults to the one that created them; sessions
   * pass the default-credentials client, so a user without delete permission can still create.
   */
  readonly cleanupWith?: (platform: string) => HttpClient;
  /**
   * Headers every request of these clients sends, after the platform's: one test's tenant id or
   * `Accept-Language`. Read on each request, so changes to the object apply from then on.
   */
  readonly headers?: Readonly<Record<string, string | Secret>>;
  /** Records how long each operation's requests take, as `<resource>.<operation>`. */
  readonly latency?: LatencyRecorder;
}

/**
 * Builds a typed client for a set of resources.
 *
 * @example
 * const api = createClient(resolveConfig(config), { products, orders });
 * const created = await api.products.create({ name: "Desk lamp" }, { expect: 201 });
 * await api.products.retrieve(created.body.id, { expect: 200 });
 */
export function createClient<const TResources extends Readonly<Record<string, Resource>>>(
  config: ResolvedConfig,
  resources: TResources,
  options: CreateClientOptions = {},
): TypedClient<TResources> {
  const platforms = new Map<string, HttpClient>();
  const platform = (name: string): HttpClient => {
    let client = platforms.get(name);
    if (!client) {
      const resolved = (config.platforms as Record<string, ResolvedConfig["platforms"][string]>)[
        name
      ];
      if (!resolved) {
        const known = Object.keys(config.platforms).join(", ");
        throw new TypeError(`Unknown platform "${name}" (configured: ${known}).`);
      }
      const auth = options.auth?.[name];
      client = new HttpClient({
        platform: resolved,
        redactor: config.redactor,
        ...(config.tokens && { tokens: config.tokens }),
        ...(options.transport && { transport: options.transport }),
        ...(auth && { auth }),
        ...(options.headers && { headers: options.headers }),
      });
      platforms.set(name, client);
    }
    return client;
  };

  const call = (
    action: Action,
    input?: Readonly<Record<string, unknown>>,
    callOptions?: CallOptions,
  ) =>
    sendAction(
      platform(action.resource.platform),
      action,
      input,
      callOptions,
      options.validate ?? true,
    );
  const api: Record<string, unknown> = { platform, call };
  for (const [key, resource] of Object.entries(resources)) {
    if (key === "platform" || key === "call")
      throw new TypeError(`"${key}" is reserved; rename that resource key.`);
    api[key] = resourceClient(key, resource, platform(resource.platform), resource.path, {
      validate: options.validate ?? true,
      ledger: options.ledger,
      cleanupOn: options.cleanupWith ?? platform,
      onlyMarked: config.onlyMarked === true,
      latency: options.latency,
    });
  }
  return api as TypedClient<TResources>;
}

interface ClientSettings {
  readonly validate: boolean;
  readonly ledger: CleanupLedger | undefined;
  /** The client that cleans up on a platform. */
  readonly cleanupOn: (platform: string) => HttpClient;
  /** Keep a created record that holds no `unique()` value (`cleanup: { onlyMarked: true }`). */
  readonly onlyMarked?: boolean;
  readonly latency?: LatencyRecorder | undefined;
}

function resourceClient(
  name: string,
  resource: Resource,
  http: HttpClient,
  basePath: string,
  settings: ClientSettings,
): unknown {
  const { validate, ledger, cleanupOn } = settings;
  const idField = resource.idField ?? "id";
  const has = (operation: Operation) => resource.operations[operation] !== undefined;
  const schemaOf = (operation: Operation) => resource.operations[operation]?.response;
  const collection = () => fillPath(basePath, {});
  /** Method and full path of an operation, honouring its `endpoint`. */
  const route = (operation: Operation, id?: RecordId) => {
    const { method, path } = endpointOf(resource, operation);
    return {
      method,
      path: joinPath(collection(), id === undefined ? path : fillPath(path, { id })),
    };
  };
  const send = async (
    operation: Operation,
    id: RecordId | undefined,
    options: RequestOptions = {},
    via: HttpClient = http,
    judged = true,
  ) => {
    const { method, path } = route(operation, id);
    let response: HttpResponse;
    try {
      response = await via.request(method, path, options);
    } catch (error) {
      if (judged && error instanceof HttpStatusError)
        settings.latency?.record(`${name}.${operation}`, error.response.responseMs);
      // A create answered 2xx but not with the status expected still made a record.
      if (operation === "create" && error instanceof HttpStatusError) created(error.response);
      throw error;
    }
    // Before the budget: a create too slow for it still made a record, which must be deleted.
    if (operation === "create") created(response);
    if (judged) settings.latency?.record(`${name}.${operation}`, response.responseMs);
    const budget =
      resource.operations[operation]?.options?.maxDurationMs ?? http.platform.maxDurationMs;
    if (judged && budget !== undefined && response.responseMs > budget) {
      throw new SlowResponseError(
        `${response.request.method} ${response.request.url}`,
        response.responseMs,
        budget,
      );
    }
    const expected = {
      ...resource.responseHeaders,
      ...resource.operations[operation]?.options?.responseHeaders,
    };
    if (validate && response.ok && Object.keys(expected).length > 0) {
      const problems = headerProblems(response.headers, expected);
      if (problems.length > 0) {
        throw new ResponseHeaderError(
          `${response.request.method} ${response.request.url}`,
          problems.map((problem) => http.redactor.redact(problem)),
        );
      }
    }
    return response;
  };
  const withBody = (options: CallOptions | undefined, body: unknown): RequestOptions => ({
    ...(resource.multipart !== undefined && { multipart: resource.multipart }),
    ...options,
    body,
  });

  const checked = async <T>(
    response: HttpResponse<T>,
    operation: Operation,
    many = false,
  ): Promise<HttpResponse<T>> => {
    const schema = schemaOf(operation);
    if (!validate || !schema || !response.ok) return response;
    const target = `${response.request.method} ${response.request.url}`;
    const values = many ? (response.body as unknown[]) : [response.body];
    const strict =
      (resource.operations[operation]?.options as { strict?: boolean } | undefined)?.strict ??
      resource.strict === true;
    const json = strict ? jsonSchemaOf(schema) : undefined;
    for (const [index, value] of values.entries()) {
      const result = await schema["~standard"].validate(value);
      const at = (path: readonly (PropertyKey | StandardSchemaV1.PathSegment)[]) =>
        many ? [index, ...path] : path;
      if (result.issues) {
        const issues = result.issues.map((issue) => ({ ...issue, path: at(issue.path ?? []) }));
        throw new SchemaValidationError(target, issues, many ? response.body : value);
      }
      if (json) {
        const extra = extraFields(value, json);
        if (extra.length > 0) {
          const issues = extra.map((path) => ({
            message: "is not in the schema (strict)",
            path: at(path),
          }));
          throw new SchemaValidationError(target, issues, many ? response.body : value);
        }
      }
    }
    return response;
  };

  const client: Record<string, unknown> = {
    definition: resource,
    http,
    idOf: (response: HttpResponse) => idOf(response, idField),
    adopt: (id: RecordId, record?: unknown) => remember(id, record),
  };

  /** The rows of the plain list or of a table page, checked against its response schema. */
  const rowsOf = async (operation: "list" | "table", options?: CallOptions) => {
    const response = await send(operation, undefined, options);
    const locator = resource.operations[operation]?.options.items;
    const items = response.ok ? listItems(response.body, locator) : response.body;
    if (response.ok && !Array.isArray(items)) {
      throw new TypeError(
        `${resource.path}: the ${operation} response is not an array. Set \`${operation}: { items }\` to where the rows are.`,
      );
    }
    return checked({ ...response, body: items }, operation, true);
  };
  if (has("list")) client.list = (options?: CallOptions) => rowsOf("list", options);
  if (has("table")) client.table = (options?: CallOptions) => rowsOf("table", options);
  if (has("retrieve")) {
    client.retrieve = async (id: RecordId, options?: CallOptions) =>
      checked(await send("retrieve", id, options), "retrieve");
  }
  if (has("create")) {
    client.create = async (body: unknown, options?: CallOptions) => {
      const response = await send("create", undefined, withBody(options, body));
      return checked(response, "create");
    };
  }
  if (has("update")) {
    client.update = async (id: RecordId, body: unknown, options?: CallOptions) =>
      checked(await send("update", id, withBody(options, body)), "update");
  }
  if (has("patch")) {
    client.patch = async (id: RecordId, body: unknown, options?: CallOptions) =>
      checked(await send("patch", id, withBody(options, body)), "patch");
  }
  if (has("delete")) {
    client.delete = async (id: RecordId, options?: CallOptions) => {
      const response = await send("delete", id, options);
      const gone = response.ok || response.status === 404 || response.status === 410;
      if (ledger && gone) ledger.forget(recordKey(id));
      return response;
    };
  }

  if (basePath.includes(":")) {
    client.scope = (params: Record<string, PathParamValue>) =>
      resourceClient(name, resource, http, fillPath(basePath, params), settings);
  }
  return client;

  function recordKey(id: RecordId): string {
    return `${resource.platform} ${collection()} ${id}`;
  }

  /** Puts a created record on the ledger; one that cannot be deleted is reported, not dropped. */
  /** Puts a successful create on the ledger, if there is one. */
  function created(response: HttpResponse): void {
    if (ledger && response.ok) track(response);
  }

  function track(response: HttpResponse): void {
    const id = idOf(response, idField);
    if (settings.onlyMarked && !holdsMarkedValue(response.body)) {
      // Not made by this test (an upsert handed back an existing record, say): never delete it.
      ledger?.add({
        label: `${name} ${String(id ?? "(no id)")} (holds no unique() value)`,
        keep: true,
        remove: async () => undefined,
      });
      return;
    }
    if (id === undefined) {
      ledger?.add({
        label: `${name} (created by ${response.request.method} ${response.request.url})`,
        remove: () => {
          throw new Error(
            `the response had no id, so it cannot be deleted. Set \`idField\` on the resource.`,
          );
        },
      });
      return;
    }
    remember(id, response.body);
  }

  function remember(id: RecordId, record: unknown): void {
    const { cleanup } = resource;
    const canDelete = has("delete");
    ledger?.add({
      label: `${name} ${id}`,
      key: recordKey(id),
      ...(cleanup === false && { keep: true }),
      remove: async () => {
        if (cleanup) {
          const call = ((
            action: Action | string,
            input?: Readonly<AnyRecord>,
            options?: CallOptions,
          ) => {
            const found = typeof action === "string" ? actionNamed(resource, action) : action;
            return sendAction(cleanupOn(found.resource.platform), found, input, options, false);
          }) as CleanupCall;
          const own = cleanupOn(resource.platform);
          return cleanup({ id, record, http: own, platform: cleanupOn, call });
        }
        if (!canDelete) {
          throw new Error(
            `the resource has no "delete" operation and no \`cleanup\`, so it cannot be removed.`,
          );
        }
        // Not judged: a slow delete still removed the record.
        return send("delete", id, {}, cleanupOn(resource.platform), false);
      },
    });
  }
}

function listItems(
  body: unknown,
  locator: string | ((body: unknown) => unknown) | undefined,
): unknown {
  if (typeof locator === "function") return locator(body);
  if (typeof locator === "string") return valueAt(body, locator);
  return body;
}

function idOf(response: HttpResponse, idField: string): RecordId | undefined {
  const candidates: unknown[] = [
    (response.body as AnyRecord | null)?.[idField],
    (response.raw as AnyRecord | null)?.[idField],
    ((response.raw as AnyRecord | null)?.data as AnyRecord | undefined)?.[idField],
    response.headers["x-content-id"],
    idFromLocation(response.headers.location),
  ];
  for (const candidate of candidates) {
    if (typeof candidate === "number" || (typeof candidate === "string" && candidate !== "")) {
      return candidate;
    }
  }
  return undefined;
}

/** The last segment of a `Location` header's path: `/products/42?view=full` gives `42`. */
function idFromLocation(location: string | undefined): string | undefined {
  if (!location) return undefined;
  try {
    const { pathname } = new URL(location, "http://location.invalid");
    const last = pathname.split("/").filter(Boolean).at(-1);
    return last === undefined ? undefined : decodeURIComponent(last);
  } catch {
    return undefined;
  }
}
