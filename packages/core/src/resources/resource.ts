import { bodyKeysOf } from "../data/schema.js";
import type { HttpMethod } from "../http/transport.js";
import { rejectUnknown } from "../plan/keys.js";
import { type DependencyRef, type ExistingOptions, isDependencyRef, ref } from "./dependency.js";
import {
  type CreateOptions,
  type DeleteOptions,
  type EndpointSpec,
  type ListOptions,
  OPERATIONS,
  type Operation,
  type OperationSpec,
  type Permission,
  type ReadOptions,
  type ResourceDefinition,
  type TableOptions,
  type WriteOptions,
} from "./options.js";
import { paginationProblem } from "./pagination.js";
import { joinPath, pathParamNames } from "./path.js";
import { responseHeadersProblem } from "./response-headers.js";
import type { StandardSchemaV1 } from "./standard-schema.js";

const DEFAULT_ENDPOINTS: Readonly<Record<Operation, EndpointSpec>> = {
  list: "GET /list",
  table: "GET /",
  retrieve: "GET /:id",
  create: "POST /",
  update: "PUT /:id",
  patch: "PATCH /:id",
  delete: "DELETE /:id",
};

const MEMBER_OPERATIONS = new Set<Operation>(["retrieve", "update", "patch", "delete"]);

/** The keys a definition takes; anything else is a typo or a cast, named with a guess. */
const DEFINITION_KEYS = {
  platform: 1,
  path: 1,
  list: 1,
  table: 1,
  retrieve: 1,
  create: 1,
  update: 1,
  patch: 1,
  delete: 1,
  idField: 1,
  strict: 1,
  responseHeaders: 1,
  multipart: 1,
  versioned: 1,
  sample: 1,
  dependsOn: 1,
  cleanup: 1,
} satisfies Record<keyof ResourceDefinition, unknown>;

const READ_KEYS = {
  endpoint: 1,
  permission: 1,
  dependsOn: 1,
  response: 1,
  maxDurationMs: 1,
  strict: 1,
  responseHeaders: 1,
} satisfies Record<keyof ReadOptions, unknown>;

const WRITE_KEYS = { ...READ_KEYS, body: 1, sample: 1, invalid: 1, negative: 1 } satisfies Record<
  keyof WriteOptions,
  unknown
>;

const LIST_KEYS = {
  ...READ_KEYS,
  items: 1,
  search: 1,
  filters: 1,
  ordering: 1,
  defaultOrdering: 1,
  pagination: 1,
  params: 1,
  meta: 1,
  rejects: 1,
} satisfies Record<keyof ListOptions, unknown>;

const OPTION_KEYS: Readonly<Record<Operation, Readonly<Record<string, unknown>>>> = {
  list: LIST_KEYS,
  table: LIST_KEYS,
  retrieve: READ_KEYS,
  create: { ...WRITE_KEYS, idempotency: 1 } satisfies Record<keyof CreateOptions, unknown>,
  update: WRITE_KEYS,
  patch: WRITE_KEYS,
  delete: {
    endpoint: 1,
    permission: 1,
    dependsOn: 1,
    allowDelete: 1,
    maxDurationMs: 1,
    responseHeaders: 1,
    soft: 1,
  } satisfies Record<keyof DeleteOptions, unknown>,
};

/** What each operation says for itself, put on the resource by mistake. */
const PER_OPERATION_HINTS = Object.fromEntries(
  [
    "endpoint",
    "permission",
    "body",
    "response",
    "invalid",
    "negative",
    "items",
    "allowDelete",
    "maxDurationMs",
  ].map((key) => [key, `it goes on each operation that has it, e.g. \`create: { ${key}: … }\``]),
);

const ENDPOINT = /^(GET|POST|PUT|PATCH|DELETE) (\/\S*)$/;

/** `"POST /:id/publish"` → method and path; `"/"` is the collection itself. */
export function parseEndpoint(
  spec: string,
  where: string,
): { readonly method: HttpMethod; readonly path: string } {
  const match = typeof spec === "string" ? ENDPOINT.exec(spec) : null;
  if (!match) {
    throw new TypeError(
      `${where}: expected "METHOD /path", e.g. "POST /:id/publish", got ${JSON.stringify(spec)}.`,
    );
  }
  const [, method, path] = match;
  return { method: method as HttpMethod, path: path === "/" ? "" : (path as string) };
}

/** The method and relative path of an operation. */
export function endpointOf(
  resource: Resource,
  operation: Operation,
): { readonly method: HttpMethod; readonly path: string } {
  const spec = resource.operations[operation];
  if (!spec) throw new TypeError(`${resource.path} has no "${operation}" operation.`);
  return { method: spec.method, path: spec.path };
}

/** Whether the resource has the operation. */
export function hasOperation(resource: Resource, operation: Operation): boolean {
  return resource.operations[operation] !== undefined;
}

/** The operations a resource has, in report order. */
export function operationsOf(resource: Resource): readonly Operation[] {
  return OPERATIONS.filter((operation) => resource.operations[operation] !== undefined);
}

/** Whether one of the permissions is enough (`{ anyOf }`) or all are needed. */
export function permissionModeOf(permission: Permission): "all" | "any" {
  return typeof permission === "object" && permission !== null && "anyOf" in permission
    ? "any"
    : "all";
}

/** `"a"`, `["a", "b"]` or `{ anyOf: ["a", "b"] }` → a list, checked. */
export function permissionList(permission: Permission, where: string): readonly string[] {
  const list =
    typeof permission === "string"
      ? [permission]
      : permissionModeOf(permission) === "any"
        ? (permission as { readonly anyOf: readonly string[] }).anyOf
        : (permission as readonly string[]);
  if (
    !Array.isArray(list) ||
    list.length === 0 ||
    list.some((p) => typeof p !== "string" || p === "")
  ) {
    throw new TypeError(`${where}: give a permission or a non-empty list of them.`);
  }
  return [...list];
}

type OptionsOf<TDef, K extends Operation> = TDef extends { readonly [P in K]?: infer O }
  ? O
  : undefined;

type SchemaIn<O, F extends "body" | "response"> = O extends {
  readonly [P in F]: infer S extends StandardSchemaV1;
}
  ? S
  : undefined;

type Either<A, B> = A extends StandardSchemaV1 ? A : B;

/** The schema of a record: `retrieve`'s response, else `create`'s, else `update`'s. */
export type RecordSchemaOf<TDef> = Either<
  SchemaIn<OptionsOf<TDef, "retrieve">, "response">,
  Either<
    SchemaIn<OptionsOf<TDef, "create">, "response">,
    SchemaIn<OptionsOf<TDef, "update">, "response">
  >
>;

/** The schema of a list item: `list`'s response, else a record's. */
export type RowSchemaOf<TDef> = Either<
  SchemaIn<OptionsOf<TDef, "list">, "response">,
  RecordSchemaOf<TDef>
>;

/** The schema of a data table row: `table`'s response, else a record's. */
export type TableRowSchemaOf<TDef> = Either<
  SchemaIn<OptionsOf<TDef, "table">, "response">,
  RecordSchemaOf<TDef>
>;

/** The schema of `create`'s body. */
export type CreateBodyOf<TDef> = SchemaIn<OptionsOf<TDef, "create">, "body">;

/** The schema of `update`'s body, else `create`'s. */
export type UpdateBodyOf<TDef> = Either<
  SchemaIn<OptionsOf<TDef, "update">, "body">,
  CreateBodyOf<TDef>
>;

/** The schema of `patch`'s body, else `update`'s. */
export type PatchBodyOf<TDef> = Either<
  SchemaIn<OptionsOf<TDef, "patch">, "body">,
  UpdateBodyOf<TDef>
>;

export type ItemInputOf<TDef> =
  CreateBodyOf<TDef> extends StandardSchemaV1
    ? StandardSchemaV1.InferInput<CreateBodyOf<TDef>>
    : Record<string, unknown>;

/** A resource as `defineResource` returns it: its definition, its operations with defaults filled, and its dependency modes. */
export type Resource<TDef extends ResourceDefinition = ResourceDefinition> = TDef & {
  readonly kind: "spectarum.resource";
  /** The operations it has, with their defaults filled in. */
  readonly operations: Readonly<Partial<Record<Operation, OperationSpec>>>;
  /** Use as a dependency that is created once per worker and shared by its tests. */
  shared(): DependencyRef;
  /**
   * Use as a dependency picked at random from the records the API already has. Picks are
   * seeded (replay with `SPECTARUM_SEED`) and never take a record a test created.
   */
  existing(options?: ExistingOptions<ItemOfDefinition<TDef>>): DependencyRef;
};

/** A record's type, without importing the client. */
export type ItemOfDefinition<TDef> =
  RecordSchemaOf<TDef> extends StandardSchemaV1
    ? StandardSchemaV1.InferOutput<RecordSchemaOf<TDef>>
    : Record<string, unknown>;

/**
 * Declares an API resource: one key per operation it has, each with what is true of it. An
 * operation it does not name does not exist: no calls, no cases. Pure data: no I/O, safe to
 * import anywhere.
 *
 * @example
 * export const staff = defineResource({
 *   platform: "admin",
 *   path: "/staff",
 *   dependsOn: { roleId: roles },
 *   list: { endpoint: "GET /all", response: StaffOption, permission: "staff.view" },
 *   table: { response: StaffRow, permission: "staff.view", search: ["name", "email"] },
 *   retrieve: { response: StaffDetail, permission: "staff.view" },
 *   create: { body: StaffCreate, permission: ["staff.add", "roles.view"], invalid: [duplicate("email")] },
 *   update: { body: StaffUpdate, permission: "staff.change" },
 *   delete: { permission: "staff.delete" },
 * });
 */
export function defineResource<const TDef extends ResourceDefinition>(
  definition: TDef,
): Resource<TDef> {
  if (typeof definition.path !== "string" || !definition.path.startsWith("/")) {
    throw new TypeError(`Resource paths must start with "/", got "${String(definition.path)}".`);
  }
  // A resource spread into a new definition (`{ ...products, delete: true }`) brings its own parts.
  if ((definition as { kind?: unknown }).kind === "spectarum.resource") {
    const {
      kind: _kind,
      operations: _operations,
      shared: _shared,
      existing: _existing,
      ...rest
    } = definition as unknown as Resource;
    definition = rest as unknown as TDef;
  }
  rejectUnknown(definition.path, definition, DEFINITION_KEYS, PER_OPERATION_HINTS);
  const headersProblem = responseHeadersProblem(definition.responseHeaders);
  if (headersProblem) throw new TypeError(`${definition.path}: ${headersProblem}.`);
  const written = OPERATIONS.filter((operation) => {
    const value: unknown = definition[operation];
    if (value === undefined || value === false) return false;
    if (value !== true && (typeof value !== "object" || value === null)) {
      throw new TypeError(
        `${operation} on ${definition.path}: give \`true\` or what is true of it, e.g. \`{ permission: "…" }\`.`,
      );
    }
    return true;
  });
  const optionsOf = (operation: Operation): CreateOptions & TableOptions & DeleteOptions => {
    const value = definition[operation];
    return (value === true || value === undefined ? {} : value) as CreateOptions &
      TableOptions &
      DeleteOptions;
  };
  for (const operation of written) {
    rejectUnknown(
      `${operation} on ${definition.path}`,
      definition[operation],
      OPTION_KEYS[operation],
    );
  }
  const record =
    optionsOf("retrieve").response ?? optionsOf("create").response ?? optionsOf("update").response;
  const operations: Partial<Record<Operation, OperationSpec>> = {};
  // An API whose paths end in a slash (Django's) has it on every one: `/orders/7/`.
  const defaultEndpoint = (operation: Operation): EndpointSpec => {
    const endpoint = DEFAULT_ENDPOINTS[operation];
    return definition.path.endsWith("/") && !endpoint.endsWith("/") ? `${endpoint}/` : endpoint;
  };
  for (const operation of written) {
    const options = optionsOf(operation);
    const where = `${operation} on ${definition.path}`;
    const { method, path } = parseEndpoint(
      options.endpoint ?? defaultEndpoint(operation),
      `${where}: endpoint`,
    );
    const problem =
      paginationProblem(options.pagination) ??
      responseHeadersProblem(options.responseHeaders) ??
      idempotencyProblem(options.idempotency) ??
      softProblem(options.soft);
    if (problem) throw new TypeError(`${where}: ${problem}.`);
    const hasId = /:id(?![A-Za-z0-9_])/.test(path);
    if (MEMBER_OPERATIONS.has(operation) && !hasId) {
      throw new TypeError(
        `${where}: the endpoint's path must contain :id, e.g. "${method} /:id/".`,
      );
    }
    if (!MEMBER_OPERATIONS.has(operation) && hasId) {
      throw new TypeError(
        `${where}: ${operation} acts on the collection, so its path cannot contain :id.`,
      );
    }
    const body =
      operation === "create"
        ? options.body
        : operation === "update"
          ? (options.body ?? optionsOf("create").body)
          : operation === "patch"
            ? (options.body ?? optionsOf("update").body ?? optionsOf("create").body)
            : undefined;
    const response = operation === "delete" ? undefined : (options.response ?? record);
    operations[operation] = Object.freeze({
      method,
      path,
      ...(body && { body }),
      ...(response && { response }),
      ...(options.permission !== undefined && {
        permission: permissionList(options.permission, `${where}: permission`),
        permissionMode: permissionModeOf(options.permission),
      }),
      options,
    });
  }
  const sameRequest = (a?: OperationSpec, b?: OperationSpec) =>
    a !== undefined &&
    b !== undefined &&
    a.method === b.method &&
    a.path.replace(/\/+$/, "") === b.path.replace(/\/+$/, "");
  // Two names for one request would test the same endpoint twice; an API with both has two.
  if (sameRequest(operations.list, operations.table)) {
    const request = `${operations.list?.method} ${joinPath(definition.path, operations.list?.path ?? "")}`;
    throw new TypeError(
      `${definition.path}: list and table are both ${request.replace(/\/+$/, "")}. They are two endpoints: give each its own (the list's default is \`GET /list\`), or keep only the one your API has.`,
    );
  }
  const stale = versionedProblem(definition.versioned, operations);
  if (stale) throw new TypeError(`${definition.path}: ${stale}.`);
  checkDependsOn(definition.dependsOn, `dependsOn on ${definition.path}`, false);
  for (const operation of written) {
    checkDependsOn(
      optionsOf(operation).dependsOn,
      `${operation}: { dependsOn } on ${definition.path}`,
      true,
    );
  }
  checkKeysUsed(definition, operations);
  const resource: Resource<TDef> = Object.freeze({
    ...definition,
    kind: "spectarum.resource" as const,
    operations: Object.freeze(operations),
    shared: (): DependencyRef => ref(resource, "shared"),
    existing: (options = {}): DependencyRef => ref(resource, "existing", options),
  });
  return resource;
}

/**
 * Every key of a `dependsOn` map must be filled somewhere: `id`, a path parameter, or a field of a
 * body that is sent (create, update, patch). A key no body has would be skipped without a word,
 * the API would get a body without it, and the failure would point anywhere but the typo
 * (`roleld`) or the casing (`role_id` for a body's `roleId`). A body that cannot be read or
 * allows extra fields takes any key, as the factory fills them all.
 */
function checkKeysUsed(
  definition: ResourceDefinition,
  operations: Partial<Record<Operation, OperationSpec>>,
): void {
  const inPath = new Set(pathParamNames(definition.path));
  // The body each write sends, as the factory reads it: create falls back to update's or patch's.
  const bodies: Partial<Record<Operation, StandardSchemaV1 | undefined>> = {
    create: operations.create?.body ?? operations.update?.body ?? operations.patch?.body,
    update: operations.update?.body,
    patch: operations.patch?.body,
  };
  /** A write's fields, `"any"` when it takes any key, or `undefined` when it sends no body. */
  const fieldsOf = (operation: Operation): ReadonlySet<string> | "any" | undefined => {
    if (!SENDS_BODY.has(operation) || !operations[operation]) return undefined;
    const body = bodies[operation];
    return body === undefined ? "any" : (bodyKeysOf(body) ?? "any");
  };
  const fills = (operation: Operation, key: string) => {
    const fields = fieldsOf(operation);
    return fields === "any" || fields?.has(key) === true;
  };
  const fail = (where: string, key: string, sent: readonly Operation[]) => {
    const known = [...new Set(sent.flatMap((operation) => [...(fieldsOf(operation) ?? [])]))];
    const has = [...inPath, ...known];
    throw new TypeError(
      `${where}: \`${key}\` is filled nowhere: it is not \`id\`, ${inPath.size > 0 ? "not in the path, " : ""}and ${sent.length > 0 ? `no body that is sent (${sent.join(", ")}) has it` : "nothing sends a body to put it in"}.${has.length > 0 ? ` Did you mean one of: ${has.join(", ")}?` : ""} Fix the name, or add the field to the body's schema.`,
    );
  };
  const writes = OPERATIONS.filter(
    (operation) => SENDS_BODY.has(operation) && operations[operation],
  );

  if (typeof definition.dependsOn === "object" && definition.dependsOn !== null) {
    for (const key of Object.keys(definition.dependsOn)) {
      if (key === "id" || inPath.has(key)) continue;
      if (!writes.some((operation) => fills(operation, key))) {
        fail(`dependsOn on ${definition.path}`, key, writes);
      }
    }
  }
  for (const operation of OPERATIONS) {
    const own = operations[operation]?.options.dependsOn;
    if (typeof own !== "object" || own === null) continue;
    for (const [key, value] of Object.entries(own)) {
      if (value === false || key === "id" || inPath.has(key) || fills(operation, key)) continue;
      fail(
        `${operation}: { dependsOn } on ${definition.path}`,
        key,
        SENDS_BODY.has(operation) ? [operation] : [],
      );
    }
  }
}

const SENDS_BODY: ReadonlySet<Operation> = new Set(["create", "update", "patch"]);

/** Each key of a `dependsOn` map is a resource, one of its modes, a function, or `false`. */
function checkDependsOn(dependsOn: unknown, where: string, inOperation: boolean): void {
  if (dependsOn === undefined || typeof dependsOn === "function") return;
  if (typeof dependsOn !== "object" || dependsOn === null) {
    throw new TypeError(`${where}: give a map of fields (\`{ roleId: roles }\`) or a function.`);
  }
  for (const [field, source] of Object.entries(dependsOn)) {
    if (source === false && inOperation) continue;
    if (!isResource(source) && !isDependencyRef(source) && typeof source !== "function") {
      throw new TypeError(
        `${where}: \`${field}\` must be a resource (e.g. \`categories\`), \`categories.shared()\`, \`categories.existing()\`, \`self…\`, a function${inOperation ? " or `false`" : ""}.`,
      );
    }
  }
}

export function isResource(value: unknown): value is Resource {
  return (
    typeof value === "object" &&
    value !== null &&
    (value as { kind?: unknown }).kind === "spectarum.resource"
  );
}

export * from "./dependency.js";
export * from "./options.js";

function idempotencyProblem(value: unknown): string | undefined {
  if (value === undefined || typeof value === "boolean") return undefined;
  if (typeof value !== "object" || value === null) {
    return "idempotency must be true or { header, conflict }";
  }
  for (const [key, setting] of Object.entries(value)) {
    if (key === "header") {
      if (typeof setting !== "string" || !/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(setting)) {
        return "idempotency.header must be a header name";
      }
    } else if (key === "conflict") {
      const statuses = Array.isArray(setting) ? setting : [setting];
      if (statuses.some((status) => !Number.isInteger(status))) {
        return "idempotency.conflict must be a status or a list of them";
      }
    } else return `idempotency.${key}: unknown option (expected header or conflict)`;
  }
  return undefined;
}

function versionedProblem(
  value: unknown,
  operations: Partial<Record<Operation, OperationSpec>>,
): string | undefined {
  if (value === undefined || value === false) return undefined;
  if (value !== true && (typeof value !== "object" || value === null)) {
    return "versioned must be true or { field, refused }";
  }
  for (const [key, setting] of Object.entries(value === true ? {} : value)) {
    if (key === "field") {
      if (typeof setting !== "string" || setting === "") return "versioned.field must name a field";
    } else if (key === "refused") {
      const statuses = Array.isArray(setting) ? setting : [setting];
      if (statuses.some((status) => !Number.isInteger(status))) {
        return "versioned.refused must be a status or a list of them";
      }
    } else return `versioned.${key}: unknown option (expected field or refused)`;
  }
  if (!operations.retrieve) return "versioned needs `retrieve`, to read a record's version";
  if (!operations.update && !operations.patch) {
    return "versioned is about `update` and `patch`, and it has neither";
  }
  return undefined;
}

function softProblem(value: unknown): string | undefined {
  if (value === undefined || typeof value === "boolean") return undefined;
  if (typeof value !== "object" || value === null) return "soft must be true or { includeDeleted }";
  for (const [key, setting] of Object.entries(value)) {
    if (key !== "includeDeleted") return `soft.${key}: unknown option (expected includeDeleted)`;
    if (typeof setting !== "object" || setting === null) {
      return "soft.includeDeleted must be the query that asks for deleted records";
    }
  }
  return undefined;
}
