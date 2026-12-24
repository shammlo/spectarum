import type { HttpResponse } from "../http/response.js";
import type { Action } from "../resources/action.js";
import type { CallOptions } from "../resources/client.js";
import { pathParamNames } from "../resources/path.js";
import type { Operation, Resource } from "../resources/resource.js";
import type { Actor } from "../session/session.js";
import { actionTarget, sendOn } from "./action-cases.js";
import { labelOf } from "./crud-cases.js";
import { type CaseContext, type NodeOptions, type PlanNode, suite, testCase } from "./plan.js";
import {
  ANY_SUCCESS,
  CHANGED,
  CREATED,
  DELETED,
  type LooseClient,
  nameOf,
  OK,
  type Params,
  resolveTarget,
  tagged,
  withVersion,
} from "./shared.js";

/** Unauthenticated, permission and persona tests. */
export function accessSuite(
  title: string,
  children: readonly PlanNode[],
  options: NodeOptions = {},
): PlanNode {
  return tagged(suite(title, children, options), "access");
}

interface Acting {
  /** Who calls actions. */
  readonly sender: Pick<CaseContext, "call"> | Pick<Actor, "call">;
  /** The client that sends the operation under test. */
  readonly client: (params: Params) => LooseClient;
  readonly options: CallOptions;
  /** For step titles: `without credentials`, `as [products.view]`. */
  readonly as: string;
}

/**
 * Sends one operation or action as someone else. The record and payload are made with the
 * default credentials first, so the outcome depends only on who sends the request.
 */
export async function perform(
  context: CaseContext,
  resource: Resource,
  what: Operation | Action,
  acting: Acting,
): Promise<void> {
  const name = nameOf(resource);
  const { options } = acting;
  if (typeof what !== "string") {
    const target = await actionTarget(context, what);
    await sendOn(context, what, target, {}, options, acting.sender);
    return;
  }
  const nested = pathParamNames(resource.path).length > 0;
  if (what === "create") {
    const built = await context.build(resource);
    const client = acting.client(built.params);
    await context.step(`create ${name} ${acting.as}`, () => client.create(built.body, options));
    return;
  }
  if (what === "list" || what === "table") {
    const params = nested
      ? (await context.build(resource, {}, { operation: what, paramsOnly: true })).params
      : {};
    const client = acting.client(params);
    await context.step(`${what} ${name} ${acting.as}`, () => client[what](options));
    return;
  }
  const { id, params, record } = await resolveTarget(context, resource, what);
  // A change sends what the happy path sends: a payload built for this operation, never the
  // stored record, whose id and read-only fields the API may refuse.
  const body =
    what === "update" || what === "patch"
      ? withVersion(
          resource,
          record,
          (await context.build(resource, undefined, { operation: what })).body,
        )
      : undefined;
  const client = acting.client(params);
  await context.step(`${what} ${name} ${id} ${acting.as}`, (): Promise<HttpResponse> => {
    switch (what) {
      case "retrieve":
        return client.retrieve(id, options);
      case "update":
      case "patch":
        return client[what](id, body, options);
      case "delete":
        return client.delete(id, options);
    }
  });
}

/** What a request that is allowed answers. */
const ALLOWED: Readonly<Record<Operation, readonly number[]>> = {
  create: CREATED,
  retrieve: OK,
  list: OK,
  table: OK,
  update: CHANGED,
  patch: CHANGED,
  delete: DELETED,
};

/**
 * "Allowed with only what it needs" and, for each permission it needs, "denied without it"
 * (every other permission granted). When any one is enough (`mode: "any"`): "allowed with only"
 * each of them, and "denied without any of them".
 */
export function permissionCases(
  resource: Resource,
  what: Operation | Action,
  needed: readonly string[],
  denied: number | readonly number[],
  mode: "all" | "any" = "all",
): PlanNode[] {
  const label = labelOf(what);
  const allowed = typeof what === "string" ? ALLOWED[what] : (what.testing.expect ?? ANY_SUCCESS);
  const send = (context: CaseContext, actor: Actor, expect: CallOptions["expect"], as: string) =>
    perform(context, resource, what, {
      sender: actor,
      client: (params) => actor.client(resource, params) as unknown as LooseClient,
      options: expect === undefined ? {} : { expect },
      as,
    });
  const list = needed.join(", ");
  const everythingBut = async (context: CaseContext, left: readonly string[]) => {
    const everything = await context.allPermissions();
    const unknown = left.find((permission) => !everything.includes(permission));
    if (unknown !== undefined) {
      throw new TypeError(
        `${label} on ${nameOf(resource)} needs "${unknown}", which access.permissions does not list.`,
      );
    }
    return context.as(everything.filter((granted) => !left.includes(granted)));
  };
  if (mode === "any") {
    return [
      ...needed.map((permission) =>
        testCase(`${label} allowed with only ${permission}`, async (context) => {
          await send(context, await context.as([permission]), allowed, `as [${permission}]`);
        }),
      ),
      testCase(`${label} denied without any of [${list}]`, async (context) => {
        await send(context, await everythingBut(context, needed), denied, `without [${list}]`);
      }),
    ];
  }
  return [
    testCase(`${label} allowed with only [${list}]`, async (context) => {
      await send(context, await context.as(needed), allowed, `as [${list}]`);
    }),
    ...needed.map((permission) =>
      testCase(`${label} denied without ${permission}`, async (context) => {
        await send(
          context,
          await everythingBut(context, [permission]),
          denied,
          `without ${permission}`,
        );
      }),
    ),
  ];
}
