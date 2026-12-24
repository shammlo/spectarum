import { type Action, isAction } from "../resources/action.js";
import type { ItemOf } from "../resources/client.js";
import { fillPath, joinPath, pathParamNames } from "../resources/path.js";
import {
  endpointOf,
  OPERATIONS,
  type Operation,
  operationsOf,
  type Resource,
  type ResourceDefinition,
} from "../resources/resource.js";
import { actionSuite } from "./action-cases.js";
import { boundaryCases } from "./boundaries.js";
import { accessSuite, perform, permissionCases } from "./crud-access.js";
import { casesFor, labelOf, needsModeOf, needsOf, type Settings } from "./crud-cases.js";
import {
  type BoundaryCases,
  type CorsCases,
  type CrudSuiteOptions,
  FLOW_KEYS,
  type Flow,
  OPERATION_KEYS,
  type OwnershipCases,
  type PermissionOptions,
  type ProtectedFieldCases,
  SUITE_KEYS,
  TABLE_HINTS,
  type UnauthenticatedCases,
} from "./crud-options.js";
import { ownershipCases } from "./crud-ownership.js";
import { protectedCases, WRITES } from "./crud-protected.js";
import { type ApiSuiteDefaults, NothingToCheck, rebuildable } from "./defaults.js";
import { NODE_KEYS, rejectUnknown } from "./keys.js";
import { type ListCases, listCases } from "./list.js";
import {
  about,
  type CaseContext,
  type PlanNode,
  type SuiteRequest,
  suite,
  testCase,
} from "./plan.js";
import {
  actsOn,
  type LooseClient,
  loose,
  nameOf,
  nodeOptions,
  resolveTarget,
  tagged,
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
  // The config's `suites` come later: a suite is made before any config is read.
  return rebuildable(build(resource, options), (defaults) =>
    build(resource, options, defaults.api(resource.platform)),
  );
}

function build<TDef extends ResourceDefinition>(
  resource: Resource<TDef>,
  options: CrudSuiteOptions<NoInfer<TDef>>,
  defaults: ApiSuiteDefaults = {},
): PlanNode {
  const { title, cases, ownership, personas, flows } = options;
  const unauthenticated: boolean | UnauthenticatedCases | undefined =
    options.unauthenticated ?? defaults.unauthenticated;
  const permissions: boolean | PermissionOptions | undefined =
    options.permissions ?? defaults.permissions;
  const protectedFields = options.protectedFields ?? defaults.protectedFields;
  const boundaries = options.boundaries ?? defaults.boundaries;
  /** Adds a check's cases. One the config turns on may have nothing to try on this resource. */
  const check = (key: keyof ApiSuiteDefaults, add: () => void) => {
    if (options[key] !== undefined) return add();
    try {
      add();
    } catch (error) {
      if (error instanceof NothingToCheck) return;
      if (!(error instanceof TypeError)) throw error;
      throw new TypeError(
        `${error.message} Or turn it off for this suite: \`crudSuite(…, { ${key}: false })\`.`,
      );
    }
  };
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
  const sent = ({ method, path }: Pick<SuiteRequest, "method" | "path">): SuiteRequest => ({
    platform: resource.platform,
    method,
    path: joinPath(resource.path, path),
  });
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
      children.push(
        about(
          suite(operation, operationCases, nodeOptions(settings)),
          sent(endpointOf(resource, operation)),
        ),
      );
    }
  }

  const actionSuites = actions.flatMap((action) => {
    const node = actionSuite(action);
    return node === undefined ? [] : [about(node, sent(action))];
  });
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
    check("unauthenticated", () => {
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
    });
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
    check("permissions", () => {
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
    });
  }

  if (ownership !== undefined && ownership !== false) {
    const settings = (ownership === true ? {} : ownership) as OwnershipCases<ResourceDefinition>;
    const where = `crudSuite(${name}).ownership`;
    rejectUnknown(where, settings, OWNERSHIP_KEYS);
    if (!has.includes("create") && !settings.record) {
      throw new TypeError(
        `${where}: the resource has no "create", so its owner cannot make a record. Make one in \`record: async (context, owner) => …\`.`,
      );
    }
    if (typeof settings.owner === "string" && settings.owner === settings.other) {
      throw new TypeError(`${where}: \`owner\` and \`other\` are both "${settings.owner}".`);
    }
    const targets = (
      settings.operations?.map((what) => lookup(what, "ownership")) ?? inSuite
    ).filter((what) => what !== "create");
    if (targets.length === 0 || settings.operations?.includes("create")) {
      throw new TypeError(
        `${where}: name operations or actions on a record someone else made; a create makes a new one.`,
      );
    }
    const lists = Object.fromEntries(
      (["list", "table"] as const).flatMap((operation) => {
        const value = options[operation];
        return typeof value === "object" ? [[operation, value]] : [];
      }),
    );
    children.push(
      accessSuite(
        "ownership",
        ownershipCases(resource, targets, settings, lists),
        nodeOptions(settings),
      ),
    );
  }

  if (protectedFields !== undefined && protectedFields !== false) {
    check("protectedFields", () => {
      const settings = (
        protectedFields === true ? {} : protectedFields
      ) as ProtectedFieldCases<ResourceDefinition>;
      const where = `crudSuite(${name}).protectedFields`;
      rejectUnknown(where, settings, PROTECTED_KEYS);
      const wrong = settings.operations?.find(
        (what) => !WRITES.includes(what) || !has.includes(what),
      );
      const writes = settings.operations ?? WRITES.filter((write) => named.includes(write));
      if (wrong !== undefined || writes.length === 0) {
        throw new (wrong === undefined ? NothingToCheck : TypeError)(
          `${where}: ${wrong === undefined ? "the suite has no create, update or patch to try" : `"${wrong}" is not a create, update or patch of the resource`}.`,
        );
      }
      children.push(
        accessSuite(
          "protected fields",
          protectedCases(resource, writes, settings),
          nodeOptions(settings),
        ),
      );
    });
  }

  if (boundaries !== undefined && boundaries !== false) {
    check("boundaries", () => {
      const settings: BoundaryCases = boundaries === true ? {} : boundaries;
      const where = `crudSuite(${name}).boundaries`;
      rejectUnknown(where, settings, BOUNDARY_KEYS);
      const wrong = settings.operations?.find(
        (what) => !WRITES.includes(what) || !has.includes(what),
      );
      if (wrong !== undefined) {
        throw new TypeError(
          `${where}: "${wrong}" is not a create, update or patch of the resource.`,
        );
      }
      children.push(
        suite(
          "boundaries",
          boundaryCases(
            resource,
            settings.operations ?? WRITES.filter((write) => named.includes(write)),
            settings,
          ).map((node) => tagged(node, "validation")),
          nodeOptions(settings),
        ),
      );
    });
  }

  if (personas && Object.keys(personas).length > 0) {
    const personaChildren = Object.entries(personas).flatMap(([persona, statuses]) =>
      Object.entries(statuses).map(([key, status]) => {
        const what = lookup(key, `personas.${persona}`);
        const expected = toArray(status);
        return testCase(`${persona} ${key} answers ${expected.join(" or ")}`, async (context) => {
          const actor = actsOn(
            await context.as(persona),
            resource,
            `crudSuite(${name}).personas.${persona}`,
          );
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

const BOUNDARY_KEYS = {
  ...NODE_KEYS,
  operations: 1,
  fields: 1,
  except: 1,
} satisfies Record<keyof BoundaryCases, unknown>;

const PROTECTED_KEYS = {
  ...NODE_KEYS,
  operations: 1,
  fields: 1,
  except: 1,
  as: 1,
  refused: 1,
  read: 1,
} satisfies Record<keyof ProtectedFieldCases, unknown>;

const OWNERSHIP_KEYS = {
  ...NODE_KEYS,
  operations: 1,
  owner: 1,
  other: 1,
  denied: 1,
  record: 1,
} satisfies Record<keyof OwnershipCases, unknown>;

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
    const url = fillPath(joinPath(resource.path, path), params);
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
