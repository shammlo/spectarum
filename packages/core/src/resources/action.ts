import type { HttpClient } from "../http/client.js";
import type { HttpResponse } from "../http/response.js";
import type { HttpMethod } from "../http/transport.js";
import type { InvalidCase } from "../plan/invalid.js";
import { NODE_KEYS, rejectUnknown } from "../plan/keys.js";
import type { NegativeOptions } from "../plan/negative.js";
import type { CaseContext, NodeOptions } from "../plan/plan.js";
import type { CallOptions, ItemOf } from "./client.js";
import { SchemaValidationError } from "./errors.js";
import {
  fillPath,
  joinPath,
  type PathParams,
  type PathParamValue,
  pathParamNames,
} from "./path.js";
import {
  type DependsOn,
  type EndpointSpec,
  isResource,
  type Permission,
  parseEndpoint,
  permissionList,
  permissionModeOf,
  type Resource,
  type ResourceDefinition,
} from "./resource.js";
import type { StandardSchemaV1 } from "./standard-schema.js";

type AnyRecord = Record<string, unknown>;
type Empty = Record<never, never>;
type Output<S, Fallback> = S extends StandardSchemaV1 ? StandardSchemaV1.InferOutput<S> : Fallback;

/** The endpoint, body and response a `defineAction` call names, as one type. */
export interface SpecOf<
  TEndpoint extends EndpointSpec,
  TBody extends StandardSchemaV1 | undefined,
  TResponse extends StandardSchemaV1 | undefined,
> {
  /** The method and path: `"POST /:id/publish"`. */
  readonly endpoint: TEndpoint;
  /** What the request accepts, as a schema. */
  readonly body: TBody;
  /** What a successful answer looks like, as a schema. */
  readonly response: TResponse;
}

/** The call an action makes: what is true of it, whatever tests it has. */
export interface ActionEndpoint {
  /** The method and path, relative to the resource's path: `"POST /:id/change-password"`. */
  readonly endpoint: EndpointSpec;
  /** What it accepts; valid bodies are generated from it, and invalid cases come from its rules. */
  readonly body?: StandardSchemaV1 | undefined;
  /** What a successful response holds: checked on every call, and the type of what it returns. */
  readonly response?: StandardSchemaV1 | undefined;
}

type PathOf<E> = E extends `${string} ${infer P}` ? P : string;

/** The path parameters of the resource and of the action. */
type ParamsOf<TDef extends ResourceDefinition, TSpec extends ActionEndpoint> = PathParams<
  TDef["path"]
> &
  PathParams<PathOf<TSpec["endpoint"]>>;

type BodyOf<TSpec extends ActionEndpoint> = TSpec["body"] extends StandardSchemaV1
  ? { readonly body: StandardSchemaV1.InferInput<TSpec["body"]> }
  : { readonly body?: unknown };

/** What a call to the action takes: its path parameters, and its body when it has one. */
export type ActionInput<TDef extends ResourceDefinition, TSpec extends ActionEndpoint> = ParamsOf<
  TDef,
  TSpec
> &
  BodyOf<TSpec>;

/** What calling an action takes: its path parameters and body, typed from its definition, then the call's options. */
export type ActionArgs<TDef extends ResourceDefinition, TSpec extends ActionEndpoint> =
  Empty extends ActionInput<TDef, TSpec>
    ? [input?: ActionInput<TDef, TSpec>, options?: CallOptions]
    : [input: ActionInput<TDef, TSpec>, options?: CallOptions];

/** What the action's body takes, typed from `body`. */
export type ActionBodyOf<TSpec extends ActionEndpoint> = TSpec["body"] extends StandardSchemaV1
  ? StandardSchemaV1.InferInput<TSpec["body"]>
  : Readonly<AnyRecord>;

/** What a successful call returns, typed from `response`. */
export type ActionResponse<TSpec extends ActionEndpoint> = Output<TSpec["response"], unknown>;

/**
 * In an action's own test, `send` fills the path from the record (`:id` is its id), and sends
 * a valid body (its `sample`, or one generated from `body`) unless you give one.
 */
export type SendInput<TDef extends ResourceDefinition, TSpec extends ActionEndpoint> = Partial<
  ParamsOf<TDef, TSpec>
> & {
  readonly body?: TSpec["body"] extends StandardSchemaV1
    ? StandardSchemaV1.InferInput<TSpec["body"]>
    : unknown;
};

/**
 * What an action's test receives: a case's context, the record it acts on and `send` for this
 * action.
 */
export interface ActionContext<TDef extends ResourceDefinition, TSpec extends ActionEndpoint>
  extends CaseContext {
  /** The record the test acts on: created with its dependencies, deleted afterwards. */
  readonly record: ItemOf<TDef>;
  /**
   * The payload that created `record`, so a password or any other write-only field is known.
   * Empty when the test did not create it (`dependsOn: { id: self.existing() }`).
   */
  readonly createdWith: Readonly<AnyRecord>;
  /**
   * Sends this action for the record. Path parameters default to the record's (`:id` is its
   * id), and the body to a valid one (`sample()`): `send({ body: { password: "…" } }, { expect: 200 })`.
   */
  send(
    input?: SendInput<TDef, TSpec>,
    options?: CallOptions,
  ): Promise<HttpResponse<ActionResponse<TSpec>>>;
  /** A valid body for the record: the action's `sample`, or one generated from `body`. */
  sample(): Promise<ActionBodyOf<TSpec>>;
}

/**
 * A test of an action: a function, or one with options. It gets one object: the case's context
 * with `record`, `createdWith`, `send` and `sample`.
 *
 * @example
 * "the new password signs in": async ({ send, record, createdWith, as }) => { … }
 */
export type ActionTestBody<TDef extends ResourceDefinition, TSpec extends ActionEndpoint> = (
  context: ActionContext<TDef, TSpec>,
) => unknown;

/** One test of an action: a function, or one with its own `dependsOn` and options. */
export type ActionTest<TDef extends ResourceDefinition, TSpec extends ActionEndpoint> =
  | ActionTestBody<TDef, TSpec>
  | (NodeOptions & {
      /** Added on top of the action's `dependsOn` for this test: `id` is its record. */
      readonly dependsOn?: DependsOn;
      readonly run: ActionTestBody<TDef, TSpec>;
    });

/** What an action can say besides its endpoint: how it is tested. */
export interface ActionTesting<TDef extends ResourceDefinition, TSpec extends ActionEndpoint> {
  /**
   * What its tests and generated cases need, on top of the resource's `dependsOn`. `id` is the
   * record they act on (default: a new one); a function makes one however it must be:
   * `dependsOn: { id: ({ create }) => create(staff, { status: "active" }) }`.
   */
  readonly dependsOn?: DependsOn;
  /** What a successful call answers, for its permission tests. Defaults to any 2xx. */
  readonly expect?: number | readonly number[];
  /**
   * A valid body for the record, for the cases it generates and for `send()` without a body.
   * Defaults to one generated from `body` (needs `data` in the config).
   */
  readonly sample?: (
    context: CaseContext,
    record: ItemOf<TDef>,
  ) => ActionBodyOf<TSpec> | Promise<ActionBodyOf<TSpec>>;
  /** Cases from `body`'s rules, one per rule. On when it has a body; options as for create. */
  readonly negative?: boolean | NegativeOptions;
  /** Requests it must reject, besides the generated ones. `data` is set on a valid body. */
  readonly invalid?: readonly InvalidCase[];
  /**
   * How to prove it worked, by title. Each gets a fresh record; check the response, that it was
   * stored, and what it changes: the new password signs in, a suspended user cannot.
   */
  readonly tests?: Readonly<Record<string, ActionTest<TDef, TSpec>>>;
}

/** An endpoint beyond create, read, update and delete, with how it is tested. */
export interface Action<
  TDef extends ResourceDefinition = ResourceDefinition,
  TSpec extends ActionEndpoint = ActionEndpoint,
> {
  /** Marks an action. */
  readonly kind: "spectarum.action";
  /** Its name in reports and permission tests: `changePassword`. */
  readonly name: string;
  /** The resource the action belongs to. */
  readonly resource: Resource<TDef>;
  /** The request's method. */
  readonly method: HttpMethod;
  /** Relative to the resource's path. */
  readonly path: string;
  /** What the request accepts, as a schema. */
  readonly body?: StandardSchemaV1;
  /** What a successful answer looks like, as a schema. */
  readonly response?: StandardSchemaV1;
  /** What a user needs to call it, for permission tests. */
  readonly permission?: readonly string[];
  /** `"any"` when one of `permission` is enough (`{ anyOf }`); otherwise all are needed. */
  readonly permissionMode?: "all" | "any";
  /** The body is sent as multipart/form-data. */
  readonly multipart?: boolean;
  /** How it is tested: its tests, `dependsOn`, and the requests it must reject. */
  readonly testing: ActionTesting<TDef, TSpec>;
}

/** The keys an action's testing takes, and an object test's. */
const TESTING_KEYS = {
  dependsOn: 1,
  expect: 1,
  sample: 1,
  negative: 1,
  invalid: 1,
  tests: 1,
} satisfies Record<keyof ActionTesting<ResourceDefinition, ActionEndpoint>, unknown>;
const TEST_KEYS = { ...NODE_KEYS, dependsOn: 1, run: 1 } satisfies Record<
  keyof Exclude<
    ActionTest<ResourceDefinition, ActionEndpoint>,
    ActionTestBody<ResourceDefinition, ActionEndpoint>
  >,
  unknown
>;

/**
 * Declares an action of a resource in one place: the call, what it needs, and how to prove it
 * worked. Call it from any test with `call(changePassword, { id, body })`; a `crudSuite` that
 * lists it runs its tests, its invalid cases and its permission tests.
 *
 * @example
 * // staff.actions.ts
 * export const changePassword = defineAction(staff, "changePassword", {
 *   endpoint: "POST /:id/change-password",
 *   body: z.object({ password: z.string().min(8) }),
 *   permission: "staff.change_password",
 *   tests: {
 *     "only the new password signs in": async ({ send, as, record }) => {
 *       await send({ body: { password: "N3w-passw0rd!" } }, { expect: 200 });
 *       await as({ email: record.email, password: "N3w-passw0rd!" }).signsIn();
 *     },
 *   },
 * });
 */
export function defineAction<
  TDef extends ResourceDefinition,
  const TEndpoint extends EndpointSpec,
  TBody extends StandardSchemaV1 | undefined = undefined,
  TResponse extends StandardSchemaV1 | undefined = undefined,
>(
  resource: Resource<TDef>,
  name: string,
  spec: {
    readonly endpoint: TEndpoint;
    readonly body?: TBody;
    readonly response?: TResponse;
    readonly permission?: Permission;
    /**
     * Send the body as multipart/form-data even when it holds no file, as an upload endpoint
     * expects. Defaults to the resource's `multipart`; a body with a file is multipart either way.
     */
    readonly multipart?: boolean;
  } & ActionTesting<TDef, SpecOf<TEndpoint, TBody, TResponse>>,
): Action<TDef, SpecOf<TEndpoint, TBody, TResponse>> {
  if (!isResource(resource)) {
    throw new TypeError(`defineAction(${name}): the first argument must be a resource.`);
  }
  if (typeof name !== "string" || !/^[A-Za-z][\w-]*$/.test(name)) {
    throw new TypeError(
      `defineAction: name it with a word, e.g. "changePassword", got ${JSON.stringify(name)}.`,
    );
  }
  const where = `${name} on ${resource.path}`;
  const { method, path } = parseEndpoint(spec.endpoint, `${where}: endpoint`);
  const { endpoint: _endpoint, body, response, permission, multipart, ...testing } = spec;
  rejectUnknown(where, testing, TESTING_KEYS);
  for (const [title, test] of Object.entries(testing.tests ?? {})) {
    const run = typeof test === "function" ? test : test?.run;
    if (typeof run !== "function") {
      throw new TypeError(`${where}: test "${title}" must be a function, or have \`run\`.`);
    }
    if (typeof test === "object") {
      rejectUnknown(`${where}: test "${title}"`, test, TEST_KEYS);
    }
  }
  const action = Object.freeze({
    kind: "spectarum.action" as const,
    name,
    resource,
    method,
    path,
    ...(body && { body }),
    ...(response && { response }),
    ...(multipart !== undefined && { multipart }),
    ...(permission !== undefined && {
      permission: permissionList(permission, `${where}: permission`),
      permissionMode: permissionModeOf(permission),
    }),
    testing: testing as ActionTesting<TDef, SpecOf<TEndpoint, TBody, TResponse>>,
  });
  // The last definition of a name wins, as when a test file defines an action again.
  const actions = registered.get(resource) ?? new Map<string, Action>();
  actions.set(name, action as unknown as Action);
  registered.set(resource, actions);
  return action;
}

/** Each resource's actions by name, as `defineAction` declares them. */
const registered = new WeakMap<Resource, Map<string, Action>>();

/**
 * The action of a resource with this name, so a resource's `cleanup` can call one without
 * importing the file that defines it: `call("refund", { id })`.
 */
export function actionNamed(resource: Resource, name: string): Action {
  const actions = registered.get(resource);
  const action = actions?.get(name);
  if (!action) {
    const known = [...(actions?.keys() ?? [])];
    throw new TypeError(
      `${resource.path} has no action named "${name}"${known.length > 0 ? ` (it has: ${known.join(", ")})` : ""}. An action is known once the file that defines it is imported: import it where the resource is used, e.g. in the spec or the setup file.`,
    );
  }
  return action;
}

export function isAction(value: unknown): value is Action {
  return (
    typeof value === "object" &&
    value !== null &&
    (value as { kind?: unknown }).kind === "spectarum.action"
  );
}

/**
 * Sends an action: fills the resource's and the action's path parameters from `input`, sends
 * `input.body`, and checks a successful response against the action's `response`.
 */
export async function sendAction(
  http: HttpClient,
  action: Action,
  input: Readonly<AnyRecord> = {},
  options: CallOptions = {},
  validate = true,
): Promise<HttpResponse> {
  const { resource } = action;
  const { body, ...params } = input as AnyRecord & { body?: unknown };
  const template = joinPath(resource.path, action.path);
  const missing = pathParamNames(template).filter((name) => params[name] === undefined);
  if (missing.length > 0) {
    throw new TypeError(
      `${action.name}: give ${missing.map((name) => `\`${name}\``).join(", ")} to call ${action.method} ${template}, e.g. \`call(${action.name}, { ${missing.map((name) => `${name}: …`).join(", ")} })\`.`,
    );
  }
  const path = fillPath(template, params as Record<string, PathParamValue>);
  const multipart = action.multipart ?? resource.multipart;
  const response = await http.request(action.method, path, {
    ...(multipart !== undefined && { multipart }),
    ...options,
    ...(body !== undefined && { body }),
  });
  if (validate && action.response && response.ok) {
    const result = await action.response["~standard"].validate(response.body);
    if (result.issues) {
      throw new SchemaValidationError(
        `${response.request.method} ${response.request.url}`,
        result.issues,
        response.body,
      );
    }
  }
  return response;
}
