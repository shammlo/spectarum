import { bodyKeysOf, type JsonSchema, jsonSchemaOf, resolve } from "../data/schema.js";
import type { HttpResponse } from "../http/response.js";
import type { Action } from "../resources/action.js";
import type { ItemOf, RecordId } from "../resources/client.js";
import { pathParamNames } from "../resources/path.js";
import type {
  CreateOptions,
  DeleteOptions,
  Operation,
  Resource,
  ResourceDefinition,
  TableOptions,
  WriteOptions,
} from "../resources/resource.js";
import type { DependsOn, Overrides } from "../session/factory.js";
import { bodyOf } from "../session/marking.js";
import type {
  ChangeCases,
  CreateCase,
  CreateCases,
  DeleteCases,
  InvalidSetting,
  NotFoundCase,
} from "./crud-options.js";
import { type InvalidCase, UNKNOWN_ID, unknownIdFor, withSelf } from "./invalid.js";
import { negativeFromSchema, relatedOf } from "./negative.js";
import { applyCase, getPath, setPath, splitFields } from "./paths.js";
import {
  type CaseBody,
  type CaseContext,
  type NodeOptions,
  type PlanNode,
  testCase,
} from "./plan.js";
import {
  type AnyRecord,
  answered,
  CHANGED,
  CREATED,
  checkRejected,
  DELETED,
  fieldOf,
  GONE,
  idField,
  type LooseClient,
  loose,
  nameOf,
  nodeOptions,
  OK,
  type Params,
  resolveTarget,
  sameValue,
  sentFields,
  statusList,
  tagged,
  toArray,
  withId,
  withVersion,
} from "./shared.js";

/** A case that proves an operation works. */
function happyCase(title: string, body: CaseBody, options: NodeOptions = {}): PlanNode {
  return tagged(testCase(title, body, options), "happy");
}

export type Settings<TDef extends ResourceDefinition> = CreateCases<TDef> &
  ChangeCases<TDef> &
  DeleteCases<TDef>;

export function labelOf(what: Operation | Action): string {
  return typeof what === "string" ? what : what.name;
}

export function needsOf(
  resource: Resource,
  what: Operation | Action,
): readonly string[] | undefined {
  return typeof what === "string" ? resource.operations[what]?.permission : what.permission;
}

/** Whether one of the permissions `needsOf` gives is enough, or all are needed. */
export function needsModeOf(resource: Resource, what: Operation | Action): "all" | "any" {
  const mode =
    typeof what === "string" ? resource.operations[what]?.permissionMode : what.permissionMode;
  return mode ?? "all";
}

/**
 * The requests a write must reject: the resource's (generated from its body, unique fields and
 * `dependsOn`, plus its `invalid` list), with the suite's list added (a case with the title of
 * one of them replaces it). `{ only }` is the suite's list alone; `false` is none.
 * Generated cases are on for create, and for update and patch when they state their own body.
 */
function invalidSet(
  resource: Resource,
  operation: "create" | "update" | "patch",
  setting: InvalidSetting<ResourceDefinition> | undefined,
): readonly InvalidCase[] {
  if (setting === false) return [];
  if (setting !== undefined && "only" in setting) return setting.only;
  const own = resourceInvalid(resource, operation);
  return setting === undefined ? own : withCases(own, setting);
}

/** `cases` added to `base`; one with the title of a case in `base` replaces it. */
function withCases(
  base: readonly InvalidCase[],
  cases: readonly InvalidCase[],
): readonly InvalidCase[] {
  const titles = new Set(cases.map((c) => c.title));
  return [...base.filter((c) => !titles.has(c.title)), ...cases];
}

/** The resource's own invalid cases for a write: generated from its body, then its list. */
function resourceInvalid(
  resource: Resource,
  operation: "create" | "update" | "patch",
): readonly InvalidCase[] {
  const spec = resource.operations[operation];
  if (!spec) return [];
  const options = spec.options as WriteOptions;
  const written = options.invalid ?? [];
  const ownBody = operation === "create" || options.body !== undefined;
  const negative = options.negative ?? (ownBody ? undefined : false);
  const generated =
    spec.body && negative !== false
      ? negativeFromSchema(
          spec.body,
          `the ${operation} body of ${nameOf(resource)}`,
          nameOf(resource),
          typeof negative === "object" ? negative : {},
          operation === "patch",
          negative === undefined,
          relatedOf(resource, operation),
        )
      : [];
  // A hand-written case replaces a generated one of the same title.
  return withCases(generated, written);
}

export function casesFor<TDef extends ResourceDefinition>(
  resource: Resource<TDef>,
  operation: Exclude<Operation, "list" | "table">,
  settings: Settings<TDef>,
): PlanNode[] {
  const canRetrieve = resource.operations.retrieve !== undefined;
  const happy = settings.valid !== false;
  const name = nameOf(resource);
  const invalid =
    operation === "create" || operation === "update" || operation === "patch"
      ? invalidSet(resource, operation, settings.invalid as InvalidSetting<ResourceDefinition>).map(
          (invalidCase) =>
            tagged(
              invalidTest(
                resource,
                operation,
                invalidCase as InvalidCase<TDef>,
                settings.dependsOn,
              ),
              "validation",
            ),
        )
      : [];
  const notFound =
    operation === "create" ? [] : notFoundCases(resource, operation, settings.notFound);

  switch (operation) {
    case "create": {
      const valid = !happy
        ? []
        : ((settings.valid as readonly CreateCase<TDef>[] | undefined) ??
          ([{ title: "creates a record" }] as readonly CreateCase<TDef>[]));
      return [
        ...valid.map(({ title, id, data, dependsOn, ...caseNode }) =>
          happyCase(
            withId(title, id),
            async (context) => {
              const built = await context.build(resource, data, {
                operation: "create",
                ...(dependsOn && { dependsOn }),
              });
              const client = loose(context, resource, built.params);
              const response = await context.step(`create ${name}`, () =>
                client.create(built.body, { expect: CREATED }),
              );
              const id = idOrFail(client, response, resource);
              const { ignore, check } = settings;
              context.assert.matches(
                response.body,
                sentFields(built.body, response.body, ignore),
                undefined,
                sameValue(context),
              );
              const stored = canRetrieve
                ? await readBack(context, client, id, built.body, ignore)
                : response.body;
              if (check) await check(context, stored as ItemOf<TDef>, built.body);
            },
            caseNode,
          ),
        ),
        ...(happy ? idempotencyCases(resource) : []),
        ...invalid,
      ];
    }

    case "retrieve":
      return [
        happyCase("returns the record", async (context) => {
          const { client, id } = await resolveTarget(context, resource, "retrieve", [
            settings.dependsOn,
          ]);
          const response = await context.step(`retrieve ${name} ${id}`, () =>
            client.retrieve(id, { expect: OK }),
          );
          // An id read from a `Location` header is text; the body's may be a number.
          const got = response.body[idField(resource)];
          context.assert.ok(
            got !== undefined && String(got) === String(id),
            `retrieve ${name} ${String(id)} answered with id ${JSON.stringify(got)}.`,
          );
        }),
        ...notFound,
      ];

    case "update":
    case "patch": {
      const { change, dependsOn, check } = settings;
      // A saved change makes a new version: the one sent is not the one that comes back.
      const versioned =
        typeof resource.versioned === "object" ? resource.versioned.field : undefined;
      const ignore = [...(settings.ignore ?? []), ...(versioned === undefined ? [] : [versioned])];
      const title = operation === "update" ? "replaces the record" : "changes the record";
      const bodyFor = async (context: CaseContext, record: AnyRecord): Promise<AnyRecord> => {
        const own =
          typeof change === "function" ? await change(context, record as ItemOf<TDef>) : change;
        // The suite's own body may say its version; else the record's is the current one.
        if (own !== undefined) return { ...withVersion(resource, record, {}), ...own };
        const { body } = await context.build(resource, undefined, {
          operation,
          ...(dependsOn && { dependsOn }),
        });
        return withVersion(resource, record, body);
      };
      const valid = happy
        ? [
            happyCase(title, async (context) => {
              const { record, client, id } = await resolveTarget(context, resource, operation, [
                dependsOn,
              ]);
              const body = await bodyFor(context, record);
              const response = await context.step(`${operation} ${name} ${id}`, () =>
                client[operation](id, body, { expect: CHANGED }),
              );
              context.assert.matches(
                response.body,
                sentFields(body, response.body, ignore),
                undefined,
                sameValue(context),
              );
              const stored = canRetrieve
                ? await readBack(context, client, id, body, ignore)
                : response.body;
              if (check) await check(context, stored as ItemOf<TDef>, body);
            }),
          ]
        : [];
      const stale =
        happy && resource.versioned ? [staleCase(resource, operation, bodyFor, dependsOn)] : [];
      return [...valid, ...stale, ...invalid, ...notFound];
    }

    case "delete": {
      const { dependsOn, gone, allowDelete } = settings;
      return [
        happyCase("removes the record", async (context) => {
          const soft = (resource.operations.delete?.options as DeleteOptions | undefined)?.soft;
          const target = await resolveTarget(context, resource, "delete", [dependsOn], {
            ...(allowDelete !== undefined && { allowDelete }),
          });
          const { client, id } = target;
          await context.step(`delete ${name} ${id}`, () => client.delete(id, { expect: DELETED }));
          if (canRetrieve) {
            await context.step(`retrieve ${name} ${id} is gone`, () =>
              client.retrieve(id, { expect: gone === undefined ? GONE : toArray(gone) }),
            );
          }
          if (soft) await checkSoftDelete(context, resource, target, soft);
        }),
        ...notFound,
      ];
    }
  }
}

/**
 * "answers 404 for a missing record": the operation on an id no record has. An update or patch
 * sends a valid body, so only the id is wrong.
 */
function notFoundCases(
  resource: Resource,
  operation: "retrieve" | "update" | "patch" | "delete",
  setting: false | NotFoundCase | undefined,
): PlanNode[] {
  if (setting === false) return [];
  const { id = unknownIdOf(resource), status = 404, ...caseNode } = setting ?? {};
  const expected = toArray(status);
  const name = nameOf(resource);
  const writes = operation === "update" || operation === "patch";
  const nested = pathParamNames(resource.path).length > 0;
  return [
    tagged(
      testCase(
        `answers ${expected.join(" or ")} for a missing record`,
        async (context) => {
          // A body, and the parent records of a nested path, so only the id is wrong.
          const built =
            writes || nested
              ? await context.build(resource, {}, { operation, paramsOnly: !writes })
              : undefined;
          const client = loose(context, resource, built?.params ?? {});
          const options = { expect: expected };
          await context.step(`${operation} ${name} ${id}, which does not exist`, () =>
            operation === "retrieve"
              ? client.retrieve(id, options)
              : operation === "delete"
                ? client.delete(id, options)
                : client[operation](id, built?.body ?? {}, options),
          );
        },
        nodeOptions(caseNode),
      ),
      "validation",
    ),
  ];
}

/**
 * An id no record of the resource has: a UUID when its `retrieve` response says the id is one
 * (`id: z.uuid()`), else a large integer. Either way a well-formed id, so the API answers
 * "not found" and not "invalid id".
 */
function unknownIdOf(resource: Resource): string | number {
  const response = jsonSchemaOf(resource.operations.retrieve?.response);
  const properties = response?.properties as Record<string, JsonSchema> | undefined;
  const id = properties?.[resource.idField ?? "id"];
  return id ? unknownIdFor(resolve(id, response as JsonSchema).schema) : UNKNOWN_ID;
}

/** One request the API must reject, with the record and payload it needs. */
function invalidTest<TDef extends ResourceDefinition>(
  resource: Resource<TDef>,
  operation: "create" | "update" | "patch",
  invalidCase: InvalidCase<TDef>,
  suiteDependsOn: DependsOn | undefined,
): PlanNode {
  const {
    title,
    id,
    data,
    without,
    defaults,
    dependsOn,
    duplicate,
    scope,
    expect,
    message,
    ...caseNode
  } = invalidCase;
  const name = nameOf(resource);

  return testCase(
    withId(title, id),
    async (context) => {
      const existing =
        operation === "create"
          ? undefined
          : await resolveTarget(context, resource, operation, [suiteDependsOn, dependsOn]);
      const fields =
        typeof data === "function"
          ? await data(withSelf(context, resource), existing?.record as ItemOf<TDef> | undefined)
          : (data ?? {});

      // A valid payload with only what the case is about made wrong. Dotted keys
      // (`"address.city"`) change one nested field and are set after the payload is built.
      const { top, paths } = splitFields(fields);
      let body: AnyRecord = { ...top };
      let params: Params = {};
      if (defaults !== false && operation !== "patch") {
        // The record's own path, so a nested resource does not make a second parent.
        const built = await context.build(
          resource,
          { ...existing?.params, ...top } as Overrides<TDef>,
          { operation, dependsOn: [suiteDependsOn, dependsOn] },
        );
        body = { ...built.body };
        params = built.params;
      }
      // Unless the case is about the version itself.
      if (operation !== "create" && defaults !== false) {
        body = { ...withVersion(resource, existing?.record, body), ...top };
      }
      body = applyCase(body, paths, without, title);

      const client = existing?.client ?? loose(context, resource, params);
      if (duplicate && operation === "create") {
        await context.step(`create the ${name} to duplicate`, () =>
          client.create(body, { expect: CREATED }),
        );
      }
      if (duplicate && operation !== "create") {
        // Under the same parent, with the target's values for the fields it is unique within.
        const shared: AnyRecord = { ...existing?.params };
        for (const field of scope ?? []) {
          shared[field] = getPath(existing?.record as AnyRecord, field);
        }
        const other = (await context.step(`create another ${name}`, () =>
          context.create(resource, shared as Overrides<TDef>),
        )) as AnyRecord;
        const copied = Array.isArray(duplicate) ? duplicate : Object.keys(expect.errors ?? {});
        // The scope's fields too, where this body takes them: a phone number unique with its
        // country code is sent with that code. A parent the body does not take stays out.
        const takes = bodyKeysOf(bodyOf(resource, operation));
        const sent = [...copied, ...(scope ?? []).filter((field) => takes?.has(field))];
        for (const field of sent) {
          body = setPath(body, field, getPath(other, field));
        }
      }

      const response =
        operation === "create"
          ? await context.step(`create ${name}`, () => client.create(body))
          : await context.step(`${operation} ${name} ${existing?.id}`, () =>
              client[operation](existing?.id as RecordId, body),
            );
      checkRejected(context, response, expect, message);
    },
    nodeOptions(caseNode),
  );
}

/** Reads the record again and checks the fields just sent were stored. */
async function readBack(
  context: CaseContext,
  client: LooseClient,
  id: RecordId,
  sent: AnyRecord,
  ignore: readonly string[] = [],
): Promise<AnyRecord> {
  const stored = await context.step(`read ${id} back`, () => client.retrieve(id, { expect: OK }));
  context.assert.matches(
    stored.body,
    sentFields(sent, stored.body, ignore),
    undefined,
    sameValue(context),
  );
  return stored.body;
}

function idOrFail(client: LooseClient, response: HttpResponse, resource: Resource): RecordId {
  const id = client.idOf(response);
  if (id === undefined) {
    throw new TypeError(
      `Created ${nameOf(resource)}, but its response has no id. Set \`idField\` on the resource.`,
    );
  }
  return id;
}

/**
 * "replays a create with the same idempotency key": the same create sent twice with one key
 * answers with one record, and with `conflict`, the key with another body is refused.
 */
function idempotencyCases(resource: Resource): PlanNode[] {
  const setting = (resource.operations.create?.options as CreateOptions | undefined)?.idempotency;
  if (!setting) return [];
  const header = (typeof setting === "object" && setting.header) || "Idempotency-Key";
  const conflict = typeof setting === "object" ? setting.conflict : undefined;
  const name = nameOf(resource);
  return [
    happyCase(`replays a create with the same ${header}`, async (context) => {
      const built = await context.build(resource, undefined, { operation: "create" });
      const client = loose(context, resource, built.params);
      const headers = { [header]: context.run.unique("idempotency") };
      const first = await context.step(`create ${name} with ${header}`, () =>
        client.create(built.body, { expect: CREATED, headers }),
      );
      const id = idOrFail(client, first, resource);
      const again = await context.step(`create ${name} again with the same ${header}`, () =>
        client.create(built.body, { expect: CREATED, headers }),
      );
      const replayed = client.idOf(again);
      context.assert.ok(
        replayed !== undefined && String(replayed) === String(id),
        `Sending the create again with the same ${header} made ${name} ${String(replayed)} instead of answering with ${name} ${String(id)}.`,
      );
      if (conflict !== undefined) {
        const other = await context.build(resource, undefined, { operation: "create" });
        await context.step(`create another ${name} with the same ${header}`, () =>
          client.create(other.body, { expect: toArray(conflict), headers }),
        );
      }
    }),
  ];
}

/**
 * "refuses a change to an old version": two people read a record, one saves, and the other's save,
 * made from what they read, must be refused and change nothing.
 */
function staleCase(
  resource: Resource,
  operation: "update" | "patch",
  bodyFor: (context: CaseContext, record: AnyRecord) => Promise<AnyRecord>,
  dependsOn: DependsOn | undefined,
): PlanNode {
  const versioned = typeof resource.versioned === "object" ? resource.versioned : {};
  const { field } = versioned;
  const refused = toArray(versioned.refused ?? (field === undefined ? 412 : [409, 412]));
  const name = nameOf(resource);
  const kept = field === undefined ? "ETag" : `\`${field}\``;
  return tagged(
    testCase("refuses a change to an old version", async (context) => {
      const { client, id } = await resolveTarget(context, resource, operation, [dependsOn]);
      const read = async (title: string) => {
        const { body, headers } = await context.step(title, () =>
          client.retrieve(id, { expect: OK }),
        );
        const version = field === undefined ? headers.etag : fieldOf(body, field);
        context.assert.ok(
          version !== undefined && version !== null,
          `retrieve ${name} ${id} answered without ${field === undefined ? "an ETag" : kept}, so a change cannot say which version it is of.`,
        );
        return { body, version };
      };
      const loaded = await read(`read ${name} ${id}, as two people do`);
      const headers =
        field === undefined ? { headers: { "if-match": String(loaded.version) } } : {};
      const first = await bodyFor(context, loaded.body);
      const second = await bodyFor(context, loaded.body);
      // Refusing every version would refuse the old one too.
      await context.step(`${operation} ${name} ${id}, as the first`, () =>
        client[operation](id, first, { ...headers, expect: CHANGED }),
      );
      const saved = await read(`read ${name} ${id} again`);
      context.assert.ok(
        String(saved.version) !== String(loaded.version),
        `The ${kept} of ${name} ${id} is still ${String(saved.version)} after a change, so an old version cannot be told from the current one.`,
      );
      // Accepting it is the finding, whatever the answer looks like.
      const response = await context.step(
        `${operation} ${name} ${id}, as the second, from the old version`,
        () => answered(() => client[operation](id, second, { ...headers, expect: refused })),
      );
      context.assert.status(
        response,
        refused,
        response.ok
          ? `${operation} accepted a change to an old version of ${name} ${id}, so the one saved in between is lost.`
          : `${operation} from an old version of ${name} ${id} answered ${response.status}, not ${statusList(refused)}.`,
      );
      const after = await read(`read ${name} ${id} once more`);
      const fields = sentFields(second, saved.body, field === undefined ? [] : [field]);
      const pick = (record: AnyRecord) =>
        JSON.stringify(Object.keys(fields).map((key) => record[key]));
      context.assert.ok(
        pick(after.body) === pick(saved.body),
        `${operation} answered ${response.status}, but changed ${name} ${id} anyway: the change saved in between is lost.`,
      );
    }),
    "validation",
  );
}

/**
 * After a soft delete: the record left the table (or list), and is in it again when asked for
 * deleted records. Both find it by its first search field, so other rows never matter.
 */
async function checkSoftDelete(
  context: CaseContext,
  resource: Resource,
  target: { readonly record: unknown; readonly id: RecordId; readonly params: Params },
  soft: NonNullable<DeleteOptions["soft"]>,
): Promise<void> {
  const name = nameOf(resource);
  const operation = resource.operations.table
    ? "table"
    : resource.operations.list
      ? "list"
      : undefined;
  if (!operation) return;
  const options = resource.operations[operation]?.options as TableOptions;
  const field = options.search?.[0];
  const value = field === undefined ? undefined : fieldOf(target.record as AnyRecord, field);
  if (field === undefined || (typeof value !== "string" && typeof value !== "number")) {
    throw new TypeError(
      `${name}: checking a soft delete looks for the record by a search field; state the ${operation}'s \`search\`.`,
    );
  }
  const search = { [options.params?.search ?? "search"]: String(value) };
  const client = loose(context, resource, target.params);
  const listed = async (query: AnyRecord, title: string) => {
    const response = await context.step(title, () =>
      client[operation]({ query: query as never, expect: OK }),
    );
    return ((response.body ?? []) as AnyRecord[]).some(
      (row) => String(row[idField(resource)]) === String(target.id),
    );
  };
  context.assert.ok(
    !(await listed(search, `${operation} ${name} without the deleted one`)),
    `${name} ${String(target.id)} is still in the ${operation} after it was deleted.`,
  );
  const includeDeleted = typeof soft === "object" ? soft.includeDeleted : undefined;
  if (includeDeleted) {
    context.assert.ok(
      await listed({ ...search, ...includeDeleted }, `${operation} ${name} with deleted ones`),
      `${name} ${String(target.id)} is not in the ${operation} asked for deleted records too (${JSON.stringify(includeDeleted)}).`,
    );
  }
}
