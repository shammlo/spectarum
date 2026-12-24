import type { Action } from "../resources/action.js";
import type { RecordId } from "../resources/client.js";
import { pagingOf } from "../resources/pagination.js";
import { pathParamNames } from "../resources/path.js";
import {
  type Operation,
  operationsOf,
  type Resource,
  type ResourceDefinition,
  type TableOptions,
} from "../resources/resource.js";
import type { Actor } from "../session/session.js";
import { sendOn } from "./action-cases.js";
import { labelOf, needsOf } from "./crud-cases.js";
import type { OwnershipCases } from "./crud-options.js";
import type { ListCases } from "./list.js";
import { baseQuery, orderingOnWire, same, statedFeatures } from "./list-support.js";
import { type CaseContext, type PlanNode, testCase } from "./plan.js";
import {
  type AnyRecord,
  actsOn,
  answered,
  CREATED,
  idField,
  type LooseClient,
  loose,
  nameOf,
  OK,
  type Params,
  paramsFrom,
  sentFields,
  type Target,
  toArray,
  withVersion,
} from "./shared.js";

type What = Exclude<Operation, "create"> | Action;
type Lists = Partial<Record<"list" | "table", ListCases<ResourceDefinition>>>;

const PAGE_SIZE = 100;
const MAX_PAGES = 50;

/**
 * One case per operation or action: a user makes a record, and another user, with the same
 * permissions, must not reach it. The owner reads the record first, so a refusal is about who
 * asks and not about a record nobody can read; after a refused change, the owner reads it again.
 */
export function ownershipCases(
  resource: Resource,
  targets: readonly What[],
  settings: OwnershipCases<ResourceDefinition>,
  lists: Lists,
): PlanNode[] {
  const name = nameOf(resource);
  const denied = toArray(settings.denied ?? [403, 404]);
  // What either user needs for its part: to make the record, read it back and delete it, and to
  // send each request. The other user is refused for not owning the record, never for a permission.
  const needed = [
    ...new Set(
      [...operationsOf(resource), ...targets].flatMap((what) => needsOf(resource, what) ?? []),
    ),
  ];

  return targets.map((what) => {
    const label = labelOf(what);
    const listed = what === "list" || what === "table";
    return testCase(
      listed ? `${label} hides it from another user` : `${label} denied to another user`,
      async (context) => {
        const where = `crudSuite(${name}).ownership`;
        const owner = actsOn(
          await actor(context, settings.owner ?? needed, "owner"),
          resource,
          `${where}.owner`,
        );
        const other = actsOn(
          await actor(context, settings.other ?? needed, "other"),
          resource,
          `${where}.other`,
        );
        const target = await ownedRecord(context, resource, owner, settings.record);
        const { id } = target;
        const mine = clientOf(owner, resource, target.params);
        const theirs = clientOf(other, resource, target.params);
        const readsBack = resource.operations.retrieve !== undefined;
        const read = (when: string, message: string) =>
          context.step(`read ${name} ${id} as its owner${when}`, async () => {
            const response = await answered(() => mine.retrieve(id, { expect: OK }));
            context.assert.status(response, OK, message);
            return response.body as AnyRecord;
          });

        if (listed) {
          const query = baseQuery(
            target.record as never,
            lists[what] ?? {},
            statedFeatures((resource.operations[what]?.options ?? {}) as TableOptions),
            (resource.operations[what]?.options as TableOptions | undefined)?.params?.search ??
              "search",
          );
          const look = (client: LooseClient, who: string, refusals: readonly number[]) =>
            context.step(`look for ${name} ${id} in the ${what} as ${who}`, () =>
              findRow(context, resource, client, what, id, query, refusals),
            );
          const own = await look(mine, "its owner", []);
          context.assert.ok(
            own.found,
            `The ${what} does not show ${name} ${id} to its owner, so hiding it from another user would prove nothing (${own.rows} row(s) read). Bring it into the ${what} with \`${what}: { query: (record) => ({ … }) }\` on the suite, or leave ${what} out of \`ownership.operations\`.`,
          );
          const seen = await look(theirs, "another user", denied);
          context.assert.ok(
            !seen.found,
            `The ${what} shows ${name} ${id} to a user who does not own it.`,
          );
          return;
        }

        const before = readsBack
          ? await read(
              "",
              `The owner cannot read ${name} ${id}, which it just made, so refusing another user would prove nothing.`,
            )
          : undefined;

        // Built like the happy path's: valid, so only the user can be the reason for a refusal.
        const body =
          what === "update" || what === "patch"
            ? withVersion(
                resource,
                before ?? target.record,
                (await context.build(resource, undefined, { operation: what })).body as AnyRecord,
              )
            : undefined;
        const response = await context.step(`${label} ${name} ${id} as another user`, () =>
          answered(() => {
            const options = { expect: denied };
            if (typeof what !== "string") {
              return sendOn(context, what, target, {}, options, other);
            }
            switch (what) {
              case "retrieve":
                return theirs.retrieve(id, options);
              case "delete":
                return theirs.delete(id, options);
              default:
                return theirs[what as "update" | "patch"](id, body, options);
            }
          }),
        );
        context.assert.status(
          response,
          denied,
          response.ok
            ? `A user who does not own ${name} ${id} could ${label} it.`
            : `Another user's ${label} of ${name} ${id} was not refused for not owning it: got ${response.status}, expected ${denied.join(" or ")}.`,
        );

        if (what === "retrieve" || before === undefined) return;
        const after = await read(
          " again",
          `${label} answered another user ${response.status}, but the owner can no longer read ${name} ${id}.`,
        );
        if (body === undefined) return;
        // Only what the request would have set: a counter or a timestamp may move on its own.
        const fields = Object.keys(sentFields(body as AnyRecord, before));
        const pick = (record: AnyRecord) => JSON.stringify(fields.map((field) => record[field]));
        context.assert.ok(
          pick(after) === pick(before),
          `${label} answered another user ${response.status}, but changed ${name} ${id} anyway (${fields
            .filter((field) => JSON.stringify(after[field]) !== JSON.stringify(before[field]))
            .join(", ")}).`,
        );
      },
    );
  });
}

/** A persona by name, or a provisioned user of its own: two with the same permissions differ. */
function actor(
  context: CaseContext,
  who: string | readonly string[],
  user: "owner" | "other",
): Promise<Actor> {
  return typeof who === "string" ? context.as(who) : context.as(who as readonly never[], { user });
}

const clientOf = (who: Actor, resource: Resource, params: Params) =>
  who.client(resource, params) as unknown as LooseClient;

/** The record under test: the suite's own, or one the owner creates. */
async function ownedRecord(
  context: CaseContext,
  resource: Resource,
  owner: Actor,
  make: OwnershipCases<ResourceDefinition>["record"],
): Promise<Target> {
  const name = nameOf(resource);
  let record: AnyRecord;
  let params: Params = {};
  let sent: AnyRecord = {};
  if (make) {
    record = (await context.step(`make ${name} for its owner`, () =>
      make(context, owner),
    )) as AnyRecord;
    if (pathParamNames(resource.path).length > 0) params = paramsFrom(resource, record ?? {});
  } else {
    const built = await context.build(resource);
    ({ params } = built);
    sent = built.body as AnyRecord;
    const response = await context.step(`create ${name} as its owner`, () =>
      answered(() => clientOf(owner, resource, params).create(sent, { expect: CREATED })),
    );
    context.assert.status(
      response,
      CREATED,
      `The owner could not create ${name}: got ${response.status}. ${
        owner.persona
          ? `Give \`ownership.owner\` a persona that may.`
          : `It has [${owner.permissions.join(", ")}], the permissions ${name}'s operations state: add what is missing there, or give \`ownership: { owner: [...] }\`.`
      }`,
    );
    record = response.body;
  }
  const id = record?.[idField(resource)] as RecordId | undefined;
  if (id === undefined) {
    throw new TypeError(
      `The ${name} record for the ownership tests has no \`${idField(resource)}\`${make ? "; return it from `ownership.record`" : ". Set `idField` on the resource"}.`,
    );
  }
  deleteAsOwner(context, resource, owner, params, id);
  return { record, client: loose(context, resource, params), id, params, sent };
}

/**
 * Deletes the record as its owner before the usual cleanup, whose credentials may be refused a
 * record of someone else's, or told it does not exist. An owner who may not delete leaves it to
 * those credentials.
 */
function deleteAsOwner(
  context: CaseContext,
  resource: Resource,
  owner: Actor,
  params: Params,
  id: RecordId,
): void {
  if (!resource.operations.delete || resource.cleanup !== undefined) return;
  context.cleanup({
    label: `${nameOf(resource)} ${id} (as its owner)`,
    remove: async () => {
      const own = await clientOf(owner, resource, params).delete(id);
      if (own.ok || own.status === 404 || own.status === 410) return own;
      const usual = await loose(context, resource, params).delete(id);
      return usual.ok ? usual : own;
    },
  });
}

/** Reads the list to its end, or until the record shows. */
async function findRow(
  context: CaseContext,
  resource: Resource,
  client: LooseClient,
  operation: "list" | "table",
  id: RecordId,
  query: AnyRecord | undefined,
  refusals: readonly number[],
): Promise<{ found: boolean; rows: number }> {
  const name = nameOf(resource);
  const options = (resource.operations[operation]?.options ?? {}) as TableOptions;
  const paging = pagingOf(options.pagination, options.params);
  const param = { ...options.params, ordering: options.params?.ordering ?? "ordering" };
  let page = paging?.first(PAGE_SIZE);
  let previous: string | undefined;
  let rows = 0;
  for (let n = 1; n <= MAX_PAGES; n++) {
    const response = await client[operation]({
      query: orderingOnWire(context, resource, { ...query, ...page }, param) as never,
    });
    if (n === 1 && refusals.includes(response.status)) return { found: false, rows };
    // Past the last page, many APIs answer 404 instead of an empty page.
    if (n > 1 && response.status === 404) return { found: false, rows };
    context.assert.status(response, OK, `The ${operation} of ${name} could not be read.`);
    const got = response.body as AnyRecord[];
    if (got.some((row) => same(row[idField(resource)], id))) return { found: true, rows };
    const seen = JSON.stringify(got);
    if (got.length === 0 || seen === previous) return { found: false, rows };
    previous = seen;
    rows += got.length;
    page = page && paging?.after(page, response.raw);
    if (!page) return { found: false, rows };
  }
  throw new Error(
    `The ${operation} of ${name} goes on after ${MAX_PAGES} pages, so whether it hides ${name} ${id} is not known. State its search fields (\`${operation}: { search: ["name"] }\`), or give the suite \`${operation}: { query: (record) => ({ … }) }\` to narrow it to the record.`,
  );
}
