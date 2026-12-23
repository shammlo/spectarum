import { leniencyOf } from "../assert/assert.js";
import type { CompareOptions } from "../assert/compare.js";
import { HttpStatusError } from "../http/errors.js";
import type { HttpResponse } from "../http/response.js";
import type { CallOptions, RecordId } from "../resources/client.js";
import { type PathParamValue, pathParamNames } from "../resources/path.js";
import {
  type DependencyValue,
  type DependsOn,
  type DependsOnContext,
  type FindOptions,
  isDependencyRef,
  isResource,
  type Operation,
  type Resource,
} from "../resources/resource.js";
import type { Actor } from "../session/session.js";
import type { InvalidExpectation } from "./invalid.js";
import type { CaseContext, NodeOptions, PlanNode } from "./plan.js";

export type AnyRecord = Record<string, unknown>;
export type Params = Readonly<Record<string, PathParamValue>>;

/** The loosely typed client the generated cases use; the resource's own types vary. */
export interface LooseClient {
  list(options?: CallOptions): Promise<HttpResponse<unknown[]>>;
  table(options?: CallOptions): Promise<HttpResponse<unknown[]>>;
  retrieve(id: RecordId, options?: CallOptions): Promise<HttpResponse<AnyRecord>>;
  create(body: unknown, options?: CallOptions): Promise<HttpResponse<AnyRecord>>;
  update(id: RecordId, body: unknown, options?: CallOptions): Promise<HttpResponse<AnyRecord>>;
  patch(id: RecordId, body: unknown, options?: CallOptions): Promise<HttpResponse<AnyRecord>>;
  delete(id: RecordId, options?: CallOptions): Promise<HttpResponse<unknown>>;
  idOf(response: HttpResponse): RecordId | undefined;
}

export const CREATED = [200, 201];
export const OK = [200];
export const CHANGED = [200, 202];
export const DELETED = [200, 202, 204];
export const UNAUTHENTICATED = 401;
export const GONE = [404, 410];
export const ANY_SUCCESS = [200, 201, 202, 204];
export const CLIENT_ERRORS = Array.from({ length: 100 }, (_, index) => 400 + index);

export const statusList = (status: number | readonly number[]) =>
  typeof status === "number" ? String(status) : status.join(" or ");

export function toArray(value: number | readonly number[]): number[] {
  return typeof value === "number" ? [value] : [...value];
}

export function nodeOptions({ tags, only, skip, serial, browser }: NodeOptions): NodeOptions {
  return {
    ...(tags !== undefined && { tags }),
    ...(browser !== undefined && { browser }),
    ...(serial !== undefined && { serial }),
    ...(only !== undefined && { only }),
    ...(skip !== undefined && { skip }),
  };
}

/**
 * What a generated case proves, as a tag every runner can filter on:
 * - `happy`: an operation or action works (create, read back, update, delete, an action's tests,
 *   "includes the record"). About one test per operation: a smoke run is `--grep @happy`.
 * - `validation`: the API's rules: a request it must reject (invalid bodies, bad list queries), or
 *   one at a rule's limit that it must accept.
 * - `list`: search, filters, ordering and pages.
 * - `access`: unauthenticated, permission and persona tests.
 */
export type CaseKind = "happy" | "validation" | "list" | "access";

/** Every tag generated cases carry, for runners that declare tags up front (Vitest). */
export const CASE_KINDS: readonly CaseKind[] = ["happy", "validation", "list", "access"];

/** The node with `kind` added to its tags; its own tags are kept. */
export function tagged<T extends PlanNode>(node: T, kind: CaseKind): T {
  const tags = [kind, ...(node.tags ?? []).filter((tag) => tag !== kind)];
  return Object.freeze({ ...node, tags }) as unknown as T;
}

/** `rejects an empty name` + `PROD-IV-POST-04` → `rejects an empty name [PROD-IV-POST-04]`. */
export function withId(title: string, id: string | undefined): string {
  return id === undefined ? title : `${title} [${id}]`;
}

export interface Target {
  readonly record: AnyRecord;
  readonly client: LooseClient;
  readonly id: RecordId;
  readonly params: Params;
  /** The payload that created it, when the case created it. */
  readonly sent: AnyRecord;
}

/** Where the record a test works on comes from: an `id` of `dependsOn`. */
export type IdSource = Exclude<DependencyValue, false>;

/** Where an operation's record comes from, said or not: the last layer with an `id`. */
export function idSourceOf(
  resource: Resource,
  operation: Operation | "action",
  extra: readonly (DependsOn | undefined)[] = [],
): IdSource | undefined {
  const layers = [
    resource.dependsOn,
    operation === "action" ? undefined : resource.operations[operation]?.options.dependsOn,
    ...extra,
  ];
  let source: IdSource | undefined;
  for (const layer of layers) {
    if (typeof layer !== "object" || layer === null || !Object.hasOwn(layer, "id")) continue;
    const value = layer.id;
    source = value === false ? undefined : value;
  }
  return source;
}

const SELF = { kind: "spectarum.dependency", mode: "create" } as const;
const SELF_EXISTING = { kind: "spectarum.dependency", mode: "existing", options: {} } as const;

/**
 * The record an operation's tests work on when its `dependsOn` has no `id`: a fresh one from the
 * resource's `create`. A resource that cannot create reads an existing record, but never
 * changes or deletes one it did not make: that needs an `id`.
 */
export function defaultSource(resource: Resource, operation: Operation | "action"): IdSource {
  if (resource.operations.create) return SELF;
  if (
    operation === "update" ||
    operation === "patch" ||
    operation === "delete" ||
    operation === "action"
  ) {
    const where = operation === "action" ? "the action's" : `\`${operation}\``;
    throw new TypeError(
      `${nameOf(resource)} has no "create", so its ${operation} tests have no record of their own to change. Say where one comes from with the \`id\` key of \`dependsOn\`, on the resource or ${where}: \`id: async ({ create, find }) => find(${nameOf(resource)}, { productId: (await create(products)).id })\` for a row another record brings, or \`id: self.existing()\` to change one already there.`,
    );
  }
  return SELF_EXISTING;
}

/**
 * The record a test works on: the `id` of `dependsOn` (the suite's or case's, then the
 * operation's, then the resource's), else a new one. A nested resource's path comes from the
 * same `dependsOn`, and a record made or picked for it is made or picked under that path.
 */
export async function resolveTarget(
  context: CaseContext,
  resource: Resource,
  operation: Operation | "action",
  extra: readonly (DependsOn | undefined)[] = [],
  settings: { readonly allowDelete?: boolean } = {},
): Promise<Target> {
  const source = idSourceOf(resource, operation, extra) ?? defaultSource(resource, operation);
  const name = nameOf(resource);
  // Deleting a record no test made needs saying so: on the suite's or the resource's delete.
  const allowDelete =
    settings.allowDelete === true ||
    (resource.operations.delete?.options as { allowDelete?: boolean } | undefined)?.allowDelete ===
      true;
  const ref = isDependencyRef(source) ? source : undefined;
  const own = isResource(source)
    ? source === resource
    : ref !== undefined && (ref.resource ?? resource) === resource;
  if (
    operation === "delete" &&
    own &&
    ref?.mode === "existing" &&
    ref.options.allowDelete !== true &&
    !allowDelete
  ) {
    throw new TypeError(
      `delete on ${name}: \`id: self.existing()\` would delete a record no test made. Give it \`allowDelete: true\` if that is what you mean.`,
    );
  }
  if (ref?.mode === "shared") {
    throw new TypeError(
      `${operation} on ${name}: \`id\` cannot be \`shared()\`: tests share it, and this one changes it. Use the resource itself or \`existing()\`.`,
    );
  }
  const nested = pathParamNames(resource.path).length > 0;
  // Made or picked here: the path first, from the operation's `dependsOn`.
  const pathOf = async () => {
    const options = { operation, paramsOnly: true, dependsOn: extra };
    return (await context.build(resource, {}, options)).params;
  };
  let params: Params = nested && own ? await pathOf() : {};

  let record: AnyRecord;
  let sent: AnyRecord = {};
  const createOwn = async (): Promise<AnyRecord> => {
    const built = await context.build(resource, params, { operation: "create" });
    const client = loose(context, resource, built.params);
    const response = await context.step(`create ${name} to work on`, () =>
      client.create(built.body, { expect: CREATED }),
    );
    params = built.params;
    sent = built.body;
    return response.body;
  };
  const pickOwn = (options: object) =>
    context.existing(resource, { ...options, orCreate: false, params }) as Promise<AnyRecord>;

  if (typeof source === "function") {
    // On delete, the function's record must be one it made itself, with `create`.
    const made = new Set<string>();
    const given = dependsOnContext(context, resource);
    const watched: DependsOnContext =
      operation === "delete"
        ? {
            ...given,
            create: (async (target: Resource, overrides?: AnyRecord) => {
              const created = (await given.create(target, overrides as never)) as AnyRecord;
              // Same endpoint, same records: a copy made with `defineResource({ ...products })` counts.
              const same =
                target === resource ||
                (target.platform === resource.platform && target.path === resource.path);
              if (same) made.add(String(created[idField(resource)]));
              return created;
            }) as DependsOnContext["create"],
          }
        : given;
    const value = await source(watched);
    record =
      typeof value === "object" && value !== null
        ? { ...(value as AnyRecord) }
        : { [idField(resource)]: value };
    const picked = record[idField(resource)];
    if (operation === "delete" && !allowDelete && !made.has(String(picked))) {
      throw new TypeError(
        `delete on ${name}: the \`id\` function gave ${name} ${String(picked)}, which it did not create, so the test would delete a record no test made. Create it in the function (\`id: ({ create }) => create(${name}, …)\`), or give delete \`allowDelete: true\` (on the resource's \`delete\` or the suite's) if that is what you mean.`,
      );
    }
  } else if (isResource(source) || ref?.mode === "create") {
    const made = isResource(source) ? source : (ref?.resource ?? resource);
    if (made === resource) record = await createOwn();
    else {
      const other = (await context.create(made)) as AnyRecord;
      record = { [idField(resource)]: other[idField(made)] };
    }
  } else if (ref?.mode === "existing") {
    const from = ref.resource ?? resource;
    const as = async (made: Promise<unknown>): Promise<AnyRecord> =>
      from === resource
        ? ((await made) as AnyRecord)
        : { [idField(resource)]: ((await made) as AnyRecord)[idField(from)] };
    try {
      record = await as(
        from === resource
          ? pickOwn(ref.options)
          : context.existing(from, { ...ref.options, orCreate: false }),
      );
    } catch (picking) {
      if (!ref.options.orCreate) throw picking;
      try {
        record = await as(from === resource ? createOwn() : context.create(from));
      } catch (creating) {
        throw new Error(
          `Could not get a ${nameOf(from)} to work on.\n  - existing: ${messageOf(picking)}\n  - create: ${messageOf(creating)}`,
        );
      }
    }
  } else {
    throw new TypeError(`${operation} on ${name}: \`id\` of \`dependsOn\` is not a source.`);
  }

  // Made elsewhere: its path from its own fields, else the operation's `dependsOn`.
  if (nested && !own) {
    params = hasParams(resource, record) ? paramsFrom(resource, record) : await pathOf();
  }
  const id = record[idField(resource)];
  if (id === undefined) {
    throw new TypeError(
      `The ${name} record to work on has no \`${idField(resource)}\`. Set \`idField\` on the resource.`,
    );
  }
  const client = loose(context, resource, params);
  // Only an id: read the whole record, so checks can compare with it.
  if (Object.keys(record).length === 1 && resource.operations.retrieve) {
    const response = await context.step(`read ${name} ${String(id)}`, () =>
      client.retrieve(id as RecordId, { expect: OK }),
    );
    record = response.body;
  }
  return { record, client, id: id as RecordId, params, sent };
}

/** What a `dependsOn` function receives, from a case's context. */
export function dependsOnContext(context: CaseContext, owner: Resource): DependsOnContext {
  return {
    create: (resource, overrides) => context.create(resource, overrides as never) as never,
    existing: (resource, options) => context.existing(resource, options as never) as never,
    find: ((target: unknown, where: AnyRecord, options?: FindOptions) =>
      context.find(
        isResource(target) ? target : owner,
        where,
        options,
      )) as DependsOnContext["find"],
    unique: (label) => context.run.unique(label),
    call: context.call,
    http: (platform) => context.http(platform),
  };
}

/**
 * A body for a change, with the record's version in it when the API reads that from the body: a
 * request that is wrong, or sent by someone else, must not be refused for being out of date.
 */
export function withVersion(
  resource: Resource,
  record: AnyRecord | undefined,
  body: AnyRecord,
): AnyRecord {
  const { versioned } = resource;
  const field = typeof versioned === "object" ? versioned.field : undefined;
  const version = field === undefined ? undefined : fieldOf(record, field);
  return field === undefined || version === undefined ? body : { ...body, [field]: version };
}

/**
 * The response, whatever its status. With `expect`, a wrong status comes before the check of the
 * body against its schema: that another user got the record matters more than its shape.
 */
export async function answered<T>(send: () => Promise<HttpResponse<T>>): Promise<HttpResponse<T>> {
  try {
    return await send();
  } catch (error) {
    if (error instanceof HttpStatusError) return error.response as HttpResponse<T>;
    throw error;
  }
}

function hasParams(resource: Resource, record: AnyRecord): boolean {
  return pathParamNames(resource.path).every(
    (name) => typeof record[name] === "string" || typeof record[name] === "number",
  );
}

/** Path parameters of a nested resource, read from the record's fields of the same name. */
export function paramsFrom(resource: Resource, record: AnyRecord): Params {
  const params: Record<string, PathParamValue> = {};
  for (const name of pathParamNames(resource.path)) {
    const value = record[name];
    if (typeof value !== "string" && typeof value !== "number") {
      throw new TypeError(
        `${nameOf(resource)} is nested (${resource.path}), but its record has no \`${name}\` to fill the path. Add \`${name}\` to its \`dependsOn\`.`,
      );
    }
    params[name] = value;
  }
  return params;
}

export function loose(context: CaseContext, resource: Resource, params: Params): LooseClient {
  return context.client(resource, params) as unknown as LooseClient;
}

export function idField(resource: Resource): string {
  return resource.idField ?? "id";
}

/** `/orders/:orderId/items` → `items`. */
export function nameOf(resource: Resource): string {
  return (
    resource.path
      .split("/")
      .filter((part) => part && !part.startsWith(":"))
      .at(-1) ?? resource.path
  );
}

/** A field by name in any casing: `created_at` finds `createdAt`. */
export function fieldOf(row: unknown, field: string): unknown {
  if (typeof row !== "object" || row === null) return undefined;
  const record = row as AnyRecord;
  if (Object.hasOwn(record, field)) return record[field];
  const wanted = field.replace(/[_-]/g, "").toLowerCase();
  const key = Object.keys(record).find((k) => k.replace(/[_-]/g, "").toLowerCase() === wanted);
  return key === undefined ? undefined : record[key];
}

/** Checks a response rejected a request as `expect` says. */
export function checkRejected(
  context: CaseContext,
  response: HttpResponse,
  expect: InvalidExpectation,
  message: string | undefined,
): void {
  const { assert } = context;
  if (response.ok) {
    // One clear failure, with the request and response; any record it made is cleaned up.
    const [field, spec] = Object.entries(expect.errors ?? {})[0] ?? [];
    if (field !== undefined && message === undefined) {
      const kind = typeof spec === "string" ? spec : spec?.kind;
      assert.fieldError(response, field, kind, {
        ...(expect.status !== undefined && { status: expect.status }),
      });
      return;
    }
    const wanted = expect.status === undefined ? "a 4xx error" : statusList(expect.status);
    assert.status(
      response,
      expect.status ?? CLIENT_ERRORS,
      `${message ?? "The API accepted a request it should reject."} Expected ${wanted}, got ${response.status}.`,
    );
    return;
  }
  const { status } = expect;
  // The status once, then each field; a wrong status is not repeated per field.
  if (status !== undefined) assert.soft.status(response, status, message);
  else {
    assert.soft.ok(
      response.status >= 400 && response.status < 500,
      message ?? `Expected a 4xx rejection, got ${response.status}.`,
    );
  }
  for (const [path, spec] of Object.entries(expect.errors ?? {})) {
    const { kind, message: text } =
      typeof spec === "string" ? { kind: spec, message: undefined } : spec;
    assert.soft.fieldError(response, path, kind, {
      status: response.status,
      ...(text !== undefined && { message: text }),
    });
  }
  if (expect.message !== undefined) {
    const actual = response.error?.message ?? "";
    assert.soft.ok(
      typeof expect.message === "string" ? actual === expect.message : expect.message.test(actual),
      `Expected the message ${String(expect.message)}, got ${JSON.stringify(actual)}.`,
    );
  }
  if (expect.body !== undefined) assert.soft.body(response, expect.body);
}

/**
 * How a generated check compares what was sent with what came back: as the config's
 * `assert.lenient` says, else with the rules that only change notation (`10.5` and `"10.50"`,
 * two formats of one instant), as an API stores a decimal or a date in its own way.
 */
export function sameValue(context: CaseContext): CompareOptions {
  return { lenient: leniencyOf(context.assert) ?? NOTATION };
}
const NOTATION = { numbers: true, dates: true } as const;

/**
 * The fields of `sent` the record also has. Write-only fields (passwords) and ids of
 * dependencies the API expands into objects are not compared.
 */
export function sentFields(
  sent: AnyRecord,
  record: unknown,
  ignore: readonly string[] = [],
): AnyRecord {
  const fields: AnyRecord = {};
  if (typeof record !== "object" || record === null) return fields;
  for (const [key, value] of Object.entries(sent)) {
    if (!Object.hasOwn(record, key) || ignore.includes(key)) continue;
    const stored = (record as AnyRecord)[key];
    if (typeof value !== "object" && typeof stored === "object" && stored !== null) continue;
    fields[key] = value;
  }
  return fields;
}

function messageOf(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

/**
 * Checks that a user signs in to the resource's platform: on another, its requests would go out
 * with the default credentials, and say nothing about it.
 */
export function actsOn(who: Actor, resource: Resource, where: string): Actor {
  if (who.platform === resource.platform) return who;
  throw new TypeError(
    who.persona
      ? `${where}: "${who.persona}" signs in to ${who.platform}, and ${nameOf(resource)} is on ${resource.platform}. Give a persona of ${resource.platform}: \`personas: { ${who.persona}: { platform: "${resource.platform}", auth: … } }\` in \`access\`.`
      : `${where}: users with chosen permissions are made on ${who.platform}, and ${nameOf(resource)} is on ${resource.platform}. Name personas of ${resource.platform} instead: \`access.personas\`, each { platform: "${resource.platform}", auth: … }.`,
  );
}
