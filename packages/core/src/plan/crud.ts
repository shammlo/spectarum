import { type Action, isAction } from "../resources/action.js";
import type { ItemOf } from "../resources/client.js";
import { fillPath, pathParamNames } from "../resources/path.js";
import {
  endpointOf,
  OPERATIONS,
  type Operation,
  operationsOf,
  type Resource,
  type ResourceDefinition,
} from "../resources/resource.js";
import { actionSuite } from "./action-cases.js";
import { accessSuite, perform, permissionCases } from "./crud-access.js";
import { casesFor, labelOf, needsModeOf, needsOf, type Settings } from "./crud-cases.js";
import {
  type CorsCases,
  type CrudSuiteOptions,
  FLOW_KEYS,
  type Flow,
  OPERATION_KEYS,
  SUITE_KEYS,
  TABLE_HINTS,
} from "./crud-options.js";
import { NODE_KEYS, rejectUnknown } from "./keys.js";
import { type ListCases, listCases } from "./list.js";
import { type CaseContext, type PlanNode, suite, testCase } from "./plan.js";
import {
  type LooseClient,
  loose,
  nameOf,
  nodeOptions,
  resolveTarget,
  toArray,
  UNAUTHENTICATED,
} from "./shared.js";

/**
 * Types flows for one resource, so they can live in their own file:
 *
 * @example
 * // orders.flows.ts
 * export const orderFlows = defineFlows(orders, {
 *   "is paid, then refunded": async ({ call }, order) => { … },
 * });
 */
export function defineFlows<TDef extends ResourceDefinition>(
  _resource: Resource<TDef>,
  flows: Readonly<Record<string, Flow<NoInfer<TDef>>>>,
): Readonly<Record<string, Flow<TDef>>> {
  return flows;
}

/**
 * The tests for a resource's operations. Without options, every operation the resource has gets
 * its tests; `create: false` leaves one out, and an object changes its tests.
 *
 * @example
 * export default crudSuite(products); // every operation
 * export const quick = crudSuite(products, { patch: false, list: false });
 */
export function crudSuite<TDef extends ResourceDefinition>(
  resource: Resource<TDef>,
  options: CrudSuiteOptions<NoInfer<TDef>> = {},
): PlanNode {
  const { title, cases, unauthenticated, permissions, personas, flows } = options;
  const name = nameOf(resource);
  if (options.actions !== undefined && !Array.isArray(options.actions)) {
    throw new TypeError(
      `crudSuite(${name}): \`actions\` is a list of actions from \`defineAction\`: \`actions: [publish, archive]\`.`,
    );
  }
  const actions = (options.actions ?? []) as readonly Action[];
  for (const action of actions) {
    if (!isAction(action)) {
      throw new TypeError(
        `crudSuite(${name}): every entry of \`actions\` must come from \`defineAction\`.`,
      );
    }
    if (action.resource !== (resource as Resource)) {
      throw new TypeError(
        `crudSuite(${name}): the action ${action.name} is of ${action.resource.path}, not ${resource.path}.`,
      );
    }
  }
  const has = operationsOf(resource);
  const children: PlanNode[] = [];
  rejectUnknown(`crudSuite(${name})`, options, SUITE_KEYS);
  for (const [flowTitle, flow] of Object.entries(flows ?? {})) {
    rejectUnknown(`crudSuite(${name}).flows["${flowTitle}"]`, flow, FLOW_KEYS);
  }
  for (const operation of OPERATIONS) {
    rejectUnknown(
      `crudSuite(${name}).${operation}`,
      options[operation],
      OPERATION_KEYS[operation],
      {
        ...TABLE_HINTS,
      },
    );
    // `invalid` is a list, `false`, or `{ only: [...] }`: name a mistyped `only`.
    const invalid = (options[operation] as { invalid?: unknown } | false | undefined) || undefined;
    const setting = invalid?.invalid;
    if (typeof setting === "object" && setting !== null && !Array.isArray(setting)) {
      const where = `crudSuite(${name}).${operation}.invalid`;
      rejectUnknown(where, setting, { only: true });
      if (!Array.isArray((setting as { only?: unknown }).only)) {
        throw new TypeError(`${where}: give a list of cases, \`false\`, or \`{ only: [...] }\`.`);
      }
    }
  }
  for (const operation of OPERATIONS) {
    const value = options[operation];
    if (value !== undefined && value !== false && !has.includes(operation)) {
      throw new TypeError(
        `crudSuite(${name}): the resource has no "${operation}" (it has ${has.join(", ") || "no operations"}). Add \`${operation}\` to it to test it.`,
      );
    }
  }
  /** Every operation the resource has, but those set to `false`. */
  const named = has.filter((operation) => options[operation] !== false);
  for (const operation of named) {
    const value = options[operation];
    const settings = (value === true || value === undefined ? {} : value) as Settings<TDef>;
    const operationCases =
      operation === "list" || operation === "table"
        ? listCases(resource, settings as ListCases<TDef>, operation)
        : casesFor(resource, operation, settings);
    if (operationCases.length > 0) {
      children.push(suite(operation, operationCases, nodeOptions(settings)));
    }
  }

  const actionSuites = actions.map(actionSuite).filter((node) => node !== undefined);
  if (actionSuites.length > 0) children.push(suite("actions", actionSuites));

  const byName = new Map<string, Operation | Action>([
    ...has.map((operation) => [operation, operation] as const),
    ...actions.map((action) => [action.name, action] as const),
  ]);
  const known = () => [...byName.keys()].join(", ");
  const lookup = (what: string, where: string): Operation | Action => {
    const found = byName.get(what);
    if (found === undefined) {
      throw new TypeError(
        `crudSuite(${name}): ${where} "${what}" is not an operation of the resource or an action in the suite (${known()}).`,
      );
    }
    return found;
  };
  const inSuite: readonly (Operation | Action)[] = [...named, ...actions];

  if (unauthenticated !== undefined && unauthenticated !== false) {
    const settings = unauthenticated === true ? {} : unauthenticated;
    const targets = settings.operations
      ? settings.operations.map((what) => lookup(what, "unauthenticated"))
      : inSuite;
    children.push(
      accessSuite(
        "unauthenticated",
        targets.map((what) =>
          testCase(`rejects ${labelOf(what)} without credentials`, (context) =>
            perform(context, resource, what, {
              sender: context,
              client: (params) => loose(context, resource, params),
              options: { auth: false, expect: settings.status ?? UNAUTHENTICATED },
              as: "without credentials",
            }),
          ),
        ),
        nodeOptions(settings),
      ),
    );
  }

  if (options.cors !== undefined) {
    const settings = options.cors;
    rejectUnknown(`crudSuite(${name}).cors`, settings, CORS_KEYS);
    if (typeof settings.origin !== "string" || !/^https?:\/\/[^/]+$/.test(settings.origin)) {
      throw new TypeError(
        `crudSuite(${name}).cors.origin: give the web app's origin, e.g. "https://admin.example.com".`,
      );
    }
    const targets = (settings.operations ?? named).map((what) => {
      const found = lookup(what, "cors");
      if (typeof found !== "string") {
        throw new TypeError(
          `crudSuite(${name}).cors: "${what}" is an action; cors checks operations.`,
        );
      }
      return found;
    });
    children.push(
      accessSuite("cors", corsCases(resource, targets, settings), nodeOptions(settings)),
    );
  }

  if (permissions !== undefined && permissions !== false) {
    const settings = permissions === true ? {} : permissions;
    const targets = settings.operations
      ? settings.operations.map((what) => lookup(what, "permissions"))
      : inSuite.filter((what) => needsOf(resource, what) !== undefined);
    if (targets.length === 0) {
      throw new TypeError(
        `crudSuite(${name}): permission tests need a \`permission\` on an operation or action, e.g. \`create: { permission: "${name}.add" }\`.`,
      );
    }
    const permissionChildren = targets.flatMap((what) => {
      const needed = needsOf(resource, what);
      if (needed === undefined) {
        throw new TypeError(
          `crudSuite(${name}): ${labelOf(what)} states no \`permission\`; add one to test it.`,
        );
      }
      const mode = needsModeOf(resource, what);
      return permissionCases(resource, what, needed, settings.denied ?? 403, mode);
    });
    children.push(accessSuite("permissions", permissionChildren, nodeOptions(settings)));
  }

  if (personas && Object.keys(personas).length > 0) {
    const personaChildren = Object.entries(personas).flatMap(([persona, statuses]) =>
      Object.entries(statuses).map(([key, status]) => {
        const what = lookup(key, `personas.${persona}`);
        const expected = toArray(status);
        return testCase(`${persona} ${key} answers ${expected.join(" or ")}`, async (context) => {
          const actor = await context.as(persona);
          await perform(context, resource, what, {
            sender: actor,
            client: (params) => actor.client(resource, params) as unknown as LooseClient,
            options: { expect: expected },
            as: `as ${persona}`,
          });
        });
      }),
    );
    children.push(accessSuite("personas", personaChildren));
  }

  if (flows && Object.keys(flows).length > 0) {
    children.push(
      suite(
        "flows",
        Object.entries(flows).map(([flowTitle, flow]) => flowCase(resource, flowTitle, flow)),
      ),
    );
  }
  children.push(...(cases ?? []));

  if (children.length === 0) {
    throw new TypeError(
      `crudSuite(${name}) has nothing to test: the resource has no operations, or all are \`false\`.`,
    );
  }
  return suite(title ?? name, children, nodeOptions(options));
}

function flowCase<TDef extends ResourceDefinition>(
  resource: Resource<TDef>,
  title: string,
  flow: Flow<TDef>,
): PlanNode {
  const { run, dependsOn, ...caseNode } =
    typeof flow === "function" ? { run: flow, dependsOn: undefined } : flow;
  return testCase(
    title,
    async (context) => {
      const { record } = await resolveTarget(context, resource, "action", [dependsOn]);
      await run(context, record as ItemOf<TDef>);
    },
    nodeOptions(caseNode),
  );
}

export * from "./crud-options.js";

const CORS_KEYS = {
  ...NODE_KEYS,
  origin: 1,
  operations: 1,
  credentials: 1,
  headers: 1,
  refuses: 1,
} satisfies Record<keyof CorsCases, unknown>;

/** A comma-separated header value as lowercase items: `GET, Post` → `["get", "post"]`. */
const items = (value: string | undefined) =>
  (value ?? "")
    .split(",")
    .map((item) => item.trim().toLowerCase())
    .filter((item) => item !== "");

/**
 * One preflight per operation from the app's origin, and with `refuses`, one from an origin that
 * must be turned away. A preflight carries no credentials, so path parameters are any value.
 */
function corsCases(
  resource: Resource,
  operations: readonly Operation[],
  settings: CorsCases,
): PlanNode[] {
  const name = nameOf(resource);
  const requested = (settings.headers ?? ["authorization", "content-type"]).map((h) =>
    h.toLowerCase(),
  );
  const preflight = (context: CaseContext, operation: Operation, origin: string) => {
    const { method, path } = endpointOf(resource, operation);
    const params = Object.fromEntries(
      [...pathParamNames(resource.path), ...pathParamNames(path)].map((key) => [key, "1"]),
    );
    const url = fillPath(`${resource.path}${path}`, params);
    return context.step(`preflight ${method} ${url} from ${origin}`, () =>
      context.http(resource.platform).request("OPTIONS", url, {
        auth: false,
        headers: {
          origin,
          "access-control-request-method": method,
          "access-control-request-headers": requested.join(","),
        },
      }),
    );
  };
  const cases = operations.map((operation) =>
    testCase(`allows ${operation} from ${settings.origin}`, async (context) => {
      const { method } = endpointOf(resource, operation);
      const response = await preflight(context, operation, settings.origin);
      const header = (key: string) => response.headers[key];
      const wildcard = settings.credentials !== true;
      const soft = context.assert.soft;
      soft.ok(
        response.status >= 200 && response.status < 300,
        `The ${name} ${operation} preflight answered ${response.status}.`,
      );
      const origin = header("access-control-allow-origin");
      soft.ok(
        origin === settings.origin || (wildcard && origin === "*"),
        `The ${name} ${operation} preflight allows origin ${JSON.stringify(origin ?? null)}, not ${settings.origin}${wildcard ? "" : " (with credentials, * does not count)"}.`,
      );
      const methods = items(header("access-control-allow-methods"));
      soft.ok(
        methods.includes(method.toLowerCase()) || (wildcard && methods.includes("*")),
        `The ${name} ${operation} preflight does not allow ${method} (allows ${methods.join(", ") || "nothing"}).`,
      );
      const allowed = items(header("access-control-allow-headers"));
      const missing = requested.filter(
        (h) => !allowed.includes(h) && !(wildcard && allowed.includes("*")),
      );
      soft.ok(
        missing.length === 0,
        `The ${name} ${operation} preflight does not allow the ${missing.join(", ")} header(s).`,
      );
      if (settings.credentials) {
        soft.ok(
          header("access-control-allow-credentials") === "true",
          `The ${name} ${operation} preflight does not allow credentials.`,
        );
      }
      context.assert.flush();
    }),
  );
  const refused = settings.refuses;
  if (refused !== undefined) {
    const operation = operations[0];
    if (operation !== undefined) {
      cases.push(
        testCase(`refuses ${refused}`, async (context) => {
          const response = await preflight(context, operation, refused);
          const origin = response.headers["access-control-allow-origin"];
          context.assert.ok(
            origin !== refused && origin !== "*",
            `The ${name} preflight from ${refused} is allowed (access-control-allow-origin: ${origin}).`,
          );
        }),
      );
    }
  }
  return cases;
}
