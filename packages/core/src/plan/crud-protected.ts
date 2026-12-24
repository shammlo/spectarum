import { compare } from "../assert/compare.js";
import { bodyFieldsOf, bodyKeysOf, type JsonSchema } from "../data/schema.js";
import type { HttpResponse } from "../http/response.js";
import type { RecordId } from "../resources/client.js";
import type { Resource, ResourceDefinition } from "../resources/resource.js";
import { bodyOf } from "../session/marking.js";
import type { Actor } from "../session/session.js";
import type { ProtectedFieldCases } from "./crud-options.js";
import { NothingToCheck } from "./defaults.js";
import { type CaseContext, type PlanNode, testCase } from "./plan.js";
import {
  type AnyRecord,
  answered,
  CHANGED,
  CREATED,
  fieldOf,
  idField,
  type LooseClient,
  loose,
  nameOf,
  OK,
  type Params,
  resolveTarget,
  sameValue,
  toArray,
  withVersion,
} from "./shared.js";

type Write = "create" | "update" | "patch";
export const WRITES: readonly Write[] = ["create", "update", "patch"];

const ACCEPTED = [200, 201, 202, 204];
const REFUSED = [400, 403, 409, 422];
/** Errors that say the API read the value; "this field is not allowed" is none of them. */
const JUDGED: ReadonlySet<string> = new Set([
  "blank",
  "null",
  "too_long",
  "too_short",
  "too_large",
  "too_small",
  "invalid_choice",
  "invalid_type",
  "invalid_format",
  "duplicate",
  "unknown_reference",
]);

/** A field a request must not set. */
interface Protected {
  readonly field: string;
  /** Its value to try: the suite's, or one unlike what the record has. */
  value(context: CaseContext, current: unknown): Promise<unknown> | unknown;
  /** Named by the suite: a response may never show it. */
  readonly named: boolean;
}

/**
 * One case per write and protected field: a valid request with the field added must be refused, or
 * leave the field as the API sets it. The fields are those a response has and the request's body
 * does not, and those the suite names.
 */
export function protectedCases(
  resource: Resource,
  operations: readonly Write[],
  settings: ProtectedFieldCases<ResourceDefinition>,
): PlanNode[] {
  const name = nameOf(resource);
  const where = `crudSuite(${name}).protectedFields`;
  const named = Object.keys(settings.fields ?? {});
  const except = new Set(settings.except ?? []);
  const shown = shownFields(resource, where, named.length > 0);
  for (const field of except) {
    if (!shown.has(field)) {
      throw new TypeError(
        `${where}: \`except\` names "${field}", which no response has (they have ${[...shown.keys()].join(", ")}).`,
      );
    }
  }
  const accepts = (operation: Write) => bodyKeysOf(bodyOf(resource, operation));
  for (const field of named) {
    if (operations.every((operation) => accepts(operation)?.has(field))) {
      throw new TypeError(
        `${where}: "${field}" is in the body of ${operations.join(" and ")}, so a request may set it.`,
      );
    }
  }

  const cases = operations.flatMap((operation) => {
    const body = accepts(operation);
    if (body === undefined && named.length === 0) {
      throw new TypeError(
        `${where}: what ${operation} accepts is not known, so neither is what it must not. Give it a \`body\` that is one object schema, name the fields (\`fields: { role: "admin" }\`), or leave ${operation} out of \`operations\`.`,
      );
    }
    const fields = new Map<string, Protected>();
    if (body !== undefined) {
      for (const [field, schema] of shown) {
        if (body.has(field) || except.has(field)) continue;
        const isId = field === idField(resource);
        fields.set(field, {
          field,
          named: false,
          value: (context, current) => otherValue(context, schema, current, isId),
        });
      }
    }
    for (const [field, given] of Object.entries(settings.fields ?? {})) {
      if (body?.has(field)) continue;
      fields.set(field, {
        field,
        named: !shown.has(field),
        value: (context) => (typeof given === "function" ? given(context) : given),
      });
    }
    return [...fields.values()].map((field) =>
      testCase(`${operation} does not set ${field.field}`, (context) =>
        attempt(context, resource, operation, field, settings),
      ),
    );
  });
  if (cases.length === 0) {
    throw new NothingToCheck(
      `${where}: every field a response has can be sent, so there is none to protect. Name one a response does not show: \`fields: { role: "admin" }\`.`,
    );
  }
  return cases;
}

/** The plain fields of the record as the API answers it, with their schemas. */
function shownFields(
  resource: Resource,
  where: string,
  lenient: boolean,
): ReadonlyMap<string, JsonSchema> {
  const { retrieve, create, update, patch } = resource.operations;
  const response = [retrieve, create, update, patch].find((o) => o?.response)?.response;
  if (!response) {
    if (lenient) return new Map();
    throw new TypeError(
      `${where}: needs the record's fields, from a response schema (\`retrieve: { response: … }\`), or named here: \`fields: { role: "admin" }\`.`,
    );
  }
  const fields = (() => {
    try {
      return bodyFieldsOf(response, `the response of ${nameOf(resource)}`);
    } catch (error) {
      if (lenient) return [];
      throw error;
    }
  })();
  return new Map(
    fields.filter(({ schema }) => isPlain(schema)).map(({ name, schema }) => [name, schema]),
  );
}

/** One value another can be made for: not a list, an object, or a choice of one. */
function isPlain(schema: JsonSchema): boolean {
  if (Array.isArray(schema.enum)) return schema.enum.length > 1;
  return (
    schema.const === undefined &&
    ["string", "number", "integer", "boolean"].includes(String(schema.type))
  );
}

/** A value the field could have, but does not: what the API would store if it took it. */
function otherValue(
  context: CaseContext,
  schema: JsonSchema,
  current: unknown,
  isId: boolean,
): unknown {
  if (Array.isArray(schema.enum)) {
    return schema.enum.find((choice) => choice !== current && choice !== null);
  }
  if (schema.type === "boolean") return current !== true;
  if (schema.type !== "string") {
    // An id far from any there is, so taking it never lands on another record; any other number
    // not one more, which a counter reaches by itself.
    return (typeof current === "number" ? current : 0) + (isId ? 900_000_000 : 7);
  }
  const text = typeof current === "string" ? current : "";
  const like = (pattern: RegExp, format: string) => schema.format === format || pattern.test(text);
  if (like(/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i, "uuid")) return crypto.randomUUID();
  if (like(/^\d{4}-\d{2}-\d{2}[T ]\d{2}:/, "date-time")) return "2001-02-03T04:05:06.000Z";
  if (like(/^\d{4}-\d{2}-\d{2}$/, "date")) return "2001-02-03";
  if (like(/^[^@\s]+@[^@\s]+$/, "email")) return `${context.run.unique("email")}@example.test`;
  if (like(/^https?:\/\//, "uri")) return "https://example.com/changed";
  return isId || text === "" ? context.run.unique("changed") : `${text}-changed`;
}

async function attempt(
  context: CaseContext,
  resource: Resource,
  operation: Write,
  target: Protected,
  settings: ProtectedFieldCases<ResourceDefinition>,
): Promise<void> {
  const { field } = target;
  const name = nameOf(resource);
  const sender: Actor | undefined =
    settings.as === undefined
      ? undefined
      : typeof settings.as === "string"
        ? await context.as(settings.as)
        : await context.as(settings.as as readonly never[]);
  const as = sender ? ` as ${sender.persona ?? `[${sender.permissions.join(", ")}]`}` : "";
  const clientOf = (params: Params) =>
    sender
      ? (sender.client(resource, params) as unknown as LooseClient)
      : loose(context, resource, params);

  /** The record as it is now: read again, or as the write answered it, with what `read` adds. */
  const stored = async (params: Params, id: RecordId | undefined, answer: unknown) => {
    let record = (answer ?? {}) as AnyRecord;
    if (id !== undefined && resource.operations.retrieve) {
      const response = await context.step(`read ${name} ${id}`, () =>
        loose(context, resource, params).retrieve(id, { expect: OK }),
      );
      record = response.body;
    }
    return settings.read
      ? { ...record, ...((await settings.read(context, record as never)) as AnyRecord) }
      : record;
  };

  /** Sends the write, plain or with the field added. */
  let send: (extra: AnyRecord) => Promise<{ response: HttpResponse<AnyRecord>; params: Params }>;
  let before: AnyRecord;
  let id: RecordId | undefined;
  if (operation === "create") {
    send = async (extra) => {
      const { body, params } = await context.build(resource);
      const client = clientOf(params);
      const response = await answered(() =>
        client.create({ ...(body as AnyRecord), ...extra }, { expect: CREATED }),
      );
      return { response, params };
    };
    const { response, params } = await context.step(`create ${name}${as}`, () => send({}));
    context.assert.status(response, CREATED, withoutIt(operation, name, field));
    before = await stored(params, loose(context, resource, params).idOf(response), response.body);
  } else {
    const made = await resolveTarget(context, resource, operation);
    id = made.id;
    before = await stored(made.params, id, made.record);
    const built = await context.build(resource, undefined, { operation });
    const body = withVersion(resource, before, built.body as AnyRecord);
    const client = clientOf(made.params);
    send = async (extra) => ({
      params: made.params,
      response: await answered(() =>
        client[operation](made.id, { ...body, ...extra }, { expect: CHANGED }),
      ),
    });
  }

  const value = await target.value(context, fieldOf(before, field));
  const holds = (record: AnyRecord) =>
    compare(fieldOf(record, field), value, sameValue(context)).length === 0;
  if (holds(before)) {
    throw new TypeError(
      `${field} of ${name} is ${JSON.stringify(value)} without being sent, so sending that proves nothing. Give another value: \`protectedFields: { fields: { ${field}: … } }\`.`,
    );
  }

  const { response, params } = await context.step(
    `${operation} ${name}${id === undefined ? "" : ` ${id}`}${as} with ${field}: ${JSON.stringify(value)}`,
    () => send({ [field]: value }),
  );
  const refused = toArray(settings.refused ?? REFUSED);
  if (!response.ok) {
    context.assert.status(response, [...refused, ...ACCEPTED]);
    const judged = response.error?.fields.find(
      (error) => plain(error.path) === plain(field) && JUDGED.has(error.kind),
    );
    if (judged) {
      context.assert.status(
        response,
        ACCEPTED,
        `${operation} refused this value of ${field}, not the field (${judged.kind}), so a value it likes may be stored. If ${field} is safe, leave it out with \`except\`; else find out by giving a valid value: \`protectedFields: { fields: { ${field}: … } }\`.`,
      );
    }
    if (operation !== "create") {
      const plainly = await context.step(`${operation} ${name} ${id}${as} without it`, () =>
        send({}),
      );
      context.assert.status(plainly.response, CHANGED, withoutIt(operation, name, field));
    }
    return;
  }

  const answeredId = loose(context, resource, params).idOf(response);
  if (id !== undefined && answeredId !== undefined && String(answeredId) !== String(id)) {
    // The write moved the record to another id: that one is to be cleaned up now.
    adopt(loose(context, resource, params), answeredId, response.body);
    id = answeredId;
  }
  const after = await stored(params, id ?? answeredId, response.body);
  if (target.named && fieldOf(after, field) === undefined) {
    throw new TypeError(
      `${operation} accepted ${field}, and no response shows ${name}'s ${field}, so whether it was stored is not known. Read it another way: \`protectedFields: { read: async ({ http }, record) => (await http("${resource.platform}").get(…)).body }\`.`,
    );
  }
  if (!holds(after)) return;
  // The request and its response, with what is wrong with them.
  context.assert.status(
    response,
    refused,
    `${operation} let the request set ${field} to ${JSON.stringify(value)}, which is not in its body's schema.`,
  );
}

const withoutIt = (operation: Write, name: string, field: string) =>
  `${operation} ${name} fails without ${field} too, so refusing ${field} would prove nothing.`;

function adopt(client: LooseClient, id: RecordId, record: unknown): void {
  (client as unknown as { adopt(id: RecordId, record: unknown): void }).adopt(id, record);
}

/** `created_at`, `createdAt`: one name. */
const plain = (name: string) => name.replace(/[_-]/g, "").toLowerCase();
