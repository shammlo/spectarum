import type { HttpResponse } from "../http/response.js";
import type { Action, ActionContext, ActionTest } from "../resources/action.js";
import type { CallOptions, ItemOf } from "../resources/client.js";
import { pathParamNames } from "../resources/path.js";
import type { DependsOn, ResourceDefinition } from "../resources/resource.js";
import type { Actor } from "../session/session.js";
import { type InvalidCase, withSelf } from "./invalid.js";
import { negativeFromSchema } from "./negative.js";
import { applyCase, splitFields } from "./paths.js";
import { type CaseContext, type PlanNode, suite, testCase } from "./plan.js";
import {
  type AnyRecord,
  checkRejected,
  fieldOf,
  nameOf,
  nodeOptions,
  resolveTarget,
  type Target,
  tagged,
  withId,
} from "./shared.js";

/** Who sends: the test's own credentials, or another user. */
type Sender = Pick<CaseContext, "call"> | Pick<Actor, "call">;

/**
 * The path parameters an action needs for a record: the resource's (`:orderId`), its id, and
 * any of the action's own that the record has a field for.
 */
function paramsFor(action: Action, target: Target): AnyRecord {
  const params: AnyRecord = { ...target.params, id: target.id };
  for (const name of pathParamNames(action.path)) {
    if (params[name] !== undefined) continue;
    const value = fieldOf(target.record, name);
    if (typeof value === "string" || typeof value === "number") params[name] = value;
  }
  return params;
}

/** A valid body for the action on this record: its `sample`, or one generated from `body`. */
export async function validBody(
  context: CaseContext,
  action: Action,
  target: Target,
): Promise<AnyRecord | undefined> {
  const { sample } = action.testing;
  if (sample) return { ...((await sample(context, target.record as never)) as AnyRecord) };
  if (!action.body) return undefined;
  return context.generate(action.body, action.name);
}

/** Sends the action on `target`, with a valid body unless `input` has one. */
export async function sendOn(
  context: CaseContext,
  action: Action,
  target: Target,
  input: AnyRecord = {},
  options?: CallOptions,
  sender: Sender = context,
): Promise<HttpResponse> {
  const body = "body" in input ? input.body : await validBody(context, action, target);
  const { body: _body, ...params } = input;
  const call = sender.call as (
    action: Action,
    input: AnyRecord,
    options?: CallOptions,
  ) => Promise<HttpResponse>;
  return context.step(`${action.name} ${nameOf(action.resource)} ${String(target.id)}`, () =>
    call(
      action,
      { ...paramsFor(action, target), ...params, ...(body !== undefined && { body }) },
      options,
    ),
  );
}

/** The record an action works on, made with the test's own credentials. */
export function actionTarget(
  context: CaseContext,
  action: Action,
  dependsOn?: DependsOn,
): Promise<Target> {
  return resolveTarget(context, action.resource, "action", [action.testing.dependsOn, dependsOn]);
}

/** Runs one of the action's own tests. */
function actionTest(
  action: Action,
  title: string,
  test: ActionTest<ResourceDefinition, never>,
): PlanNode {
  const { run, dependsOn, ...node } =
    typeof test === "function" ? { run: test, dependsOn: undefined } : test;
  return testCase(
    title,
    async (context) => {
      const made = await actionTarget(context, action, dependsOn);
      const actionContext: ActionContext<ResourceDefinition, never> = {
        ...context,
        record: made.record as ItemOf<ResourceDefinition>,
        createdWith: made.sent,
        send: (input, options) =>
          sendOn(context, action, made, input as AnyRecord, options) as never,
        sample: async () => ((await validBody(context, action, made)) ?? {}) as never,
      };
      await run(actionContext);
    },
    nodeOptions(node),
  );
}

/** A request the action must reject. */
function invalidActionTest(action: Action, invalidCase: InvalidCase): PlanNode {
  const { title, id, data, without, defaults, dependsOn, duplicate, expect, message, ...node } =
    invalidCase;
  if (duplicate) {
    throw new TypeError(
      `${action.name}: invalid case "${title}" uses \`duplicate\`, which applies to create, update and patch only.`,
    );
  }
  return testCase(
    withId(title, id),
    async (context) => {
      // Its `dependsOn` adds to the action's: `id` is a record in another state, say.
      const target = await actionTarget(context, action, dependsOn);
      const fields =
        typeof data === "function"
          ? await data(withSelf(context, action.resource), target.record as never)
          : (data ?? {});
      const { top, paths } = splitFields(fields);
      const valid: AnyRecord =
        defaults === false ? { ...top } : { ...(await validBody(context, action, target)), ...top };
      const body = applyCase(valid, paths, without, title);
      const response = await sendOn(context, action, target, { body });
      checkRejected(context, response, expect, message);
    },
    nodeOptions(node),
  );
}

/**
 * What a suite runs for an action: its own tests, then the requests it must reject (from its
 * body's rules and its `invalid` list). Permission and unauthenticated tests are in the suite's
 * `permissions` and `unauthenticated`, next to the operations'.
 */
export function actionSuite(action: Action): PlanNode | undefined {
  const { tests = {}, invalid = [], negative } = action.testing;
  const generated =
    action.body && negative !== false
      ? negativeFromSchema(
          action.body,
          `the body of ${action.name}`,
          action.name,
          typeof negative === "object" ? negative : {},
          false,
          negative === undefined,
        )
      : [];
  const written = new Set(invalid.map((c) => c.title));
  const cases = [...generated.filter((c) => !written.has(c.title)), ...invalid];
  const children = [
    ...Object.entries(tests).map(([title, test]) =>
      tagged(actionTest(action, title, test as never), "happy"),
    ),
    ...cases.map((c) => tagged(invalidActionTest(action, c), "validation")),
  ];
  return children.length === 0 ? undefined : suite(action.name, children);
}
