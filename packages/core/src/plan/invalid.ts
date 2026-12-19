import type { FieldErrorKind } from "../api-errors/types.js";
import { type JsonSchema, jsonSchemaOf } from "../data/schema.js";
import type { ItemOf } from "../resources/client.js";
import type { Resource, ResourceDefinition } from "../resources/resource.js";
import type { StandardSchemaV1 } from "../resources/standard-schema.js";
import type { DependsOn, Overrides } from "../session/factory.js";
import type { CaseContext, NodeOptions } from "./plan.js";

type AnyRecord = Record<string, unknown>;

/** The error a field should report: its kind, or the kind and the exact message. */
export type FieldErrorSpec =
  | FieldErrorKind
  | { readonly kind?: FieldErrorKind; readonly message?: string | RegExp };

/** What an invalid request must answer. */
export interface InvalidExpectation {
  /** Expected status. Defaults to any 4xx. */
  readonly status?: number | readonly number[];
  /**
   * Errors per field, by kind, so the same case passes on any backend:
   * `{ name: "required", categoryId: "required" }`. `""` is an error about the whole body.
   */
  readonly errors?: Readonly<Record<string, FieldErrorSpec>>;
  /** The top-level message (`detail`, `message`…), exact or as a pattern. */
  readonly message?: string | RegExp;
  /** Part of the body to match, for teams that assert the raw error body. */
  readonly body?: unknown;
}

/**
 * One request the API must reject. Works for `create`, `update` and `patch`.
 *
 * @example
 * { id: "PROD-IV-POST-04", title: "rejects an empty name", data: { name: "" },
 *   expect: { status: 422, errors: { name: "blank" } } }
 */
export interface InvalidCase<TDef extends ResourceDefinition = ResourceDefinition>
  extends NodeOptions {
  /** The case's title: `rejects an empty name`. */
  readonly title: string;
  /** Your own test id, shown after the title: `rejects an empty name [PROD-IV-POST-04]`. */
  readonly id?: string;
  /**
   * Fields to send. Set on top of a valid payload (the resource's defaults), so only what
   * the case is about is wrong. A key with a dot is a path to a nested field: `{ "address.city":
   * "" }` changes the city and keeps the rest of the address; `"items.0.quantity"` reaches into
   * an array. A function receives the context and, for update and patch, the target record.
   * The context's `self` is the resource under test, so a case on a resource can make another
   * of its records without naming it: `data: async ({ create, self }) => ({ name: (await
   * create(self)).name })`.
   */
  readonly data?:
    | Overrides<TDef>
    | AnyRecord
    | ((
        context: InvalidCaseContext<TDef>,
        record?: ItemOf<TDef>,
      ) => Promise<AnyRecord> | AnyRecord);
  /**
   * Fields to leave out of the payload, e.g. `["name"]` for a required-field case, or
   * `["address.city"]` for a nested one.
   */
  readonly without?: readonly string[];
  /**
   * `false` sends `data` alone: no sample, no dependencies created. Like `data: {}` to check
   * every required field at once. Defaults to `true`.
   */
  readonly defaults?: boolean;
  /**
   * Added on top of the resource's, the operation's (or action's) and the suite's `dependsOn` for
   * this case; `false` drops a key. `id` is the record it works on, e.g. an order in another
   * state for an action: `dependsOn: { id: ({ create }) => create(orders) }`.
   */
  readonly dependsOn?: DependsOn;
  /**
   * The value must already exist. On create, the same payload is sent twice and the second
   * must fail. On update and patch, these fields (or, for `true`, those in `expect.errors`) are
   * copied from another record created first. Name them when the API reports a duplicate with
   * no field, e.g. a 409 with a message only: `duplicate: ["email"]`.
   */
  readonly duplicate?: boolean | readonly string[];
  /**
   * For a duplicate on update or patch: the fields the value is unique within (a parent's id).
   * The other record is made with the target's values for them, and under the target's parent
   * for a nested resource, so the copy collides.
   */
  readonly scope?: readonly string[];
  /** What the API must answer: the status, and the errors on fields. */
  readonly expect: InvalidExpectation;
  /** Shown when the case fails: what should not have been possible. */
  readonly message?: string;
}

/** What an invalid case's `data` function receives: the case's context and the resource. */
export interface InvalidCaseContext<TDef extends ResourceDefinition = ResourceDefinition>
  extends CaseContext {
  /** The resource whose write is tested. */
  readonly self: Resource<TDef>;
}

/** The case's context with `self`, the resource under test, for a case's `data` function. */
export function withSelf<TDef extends ResourceDefinition>(
  context: CaseContext,
  resource: Resource<TDef>,
): InvalidCaseContext<TDef> {
  return Object.assign(Object.create(context) as CaseContext, { self: resource });
}

/**
 * A list of invalid cases, so they can live in their own file. The resource is optional and
 * only for the editor: it suggests field names in `data` and types the `record` a data
 * function receives. It never rejects a value; invalid cases send wrong values on purpose.
 *
 * @example
 * // products.invalid.ts
 * export const createInvalid = invalidCases(products, [missing("name"), tooLong("name", 151)]);
 * export const loose = invalidCases([missing("name")]); // no field checking
 */
export function invalidCases<TDef extends ResourceDefinition>(
  resource: Resource<TDef>,
  cases: readonly InvalidCase<NoInfer<TDef>>[],
): readonly InvalidCase<TDef>[];
/** A list of invalid cases without a resource: no field names are checked. */
export function invalidCases(cases: readonly InvalidCase[]): readonly InvalidCase[];
export function invalidCases(
  first: Resource | readonly InvalidCase[],
  cases?: readonly InvalidCase[],
): readonly InvalidCase[] {
  return Array.isArray(first) ? first : (cases ?? []);
}

type Extra = Partial<Omit<InvalidCase, "expect">> & { readonly expect?: InvalidExpectation };

function make(base: InvalidCase, extra: Extra = {}): InvalidCase {
  return {
    ...base,
    ...extra,
    expect: { ...base.expect, ...extra.expect },
  } as InvalidCase;
}

/** `1 character`, `151 characters`. */
function characters(length: number): string {
  return `${length} character${length === 1 ? "" : "s"}`;
}

/** The field is left out: `rejects missing name`. */
export function missing(field: string, extra?: Extra): InvalidCase {
  return make(
    {
      title: `rejects missing ${field}`,
      without: [field],
      expect: { errors: { [field]: "required" } },
    },
    extra,
  );
}

/** The field is an empty string: `rejects blank name`. */
export function blank(field: string, extra?: Extra): InvalidCase {
  return make(
    {
      title: `rejects blank ${field}`,
      data: { [field]: "" },
      expect: { errors: { [field]: "blank" } },
    },
    extra,
  );
}

/** The field is `null`: `rejects null name`. */
export function nullValue(field: string, extra?: Extra): InvalidCase {
  return make(
    {
      title: `rejects null ${field}`,
      data: { [field]: null },
      expect: { errors: { [field]: "null" } },
    },
    extra,
  );
}

/** A string of `length` characters: `tooLong("name", 151)` → `rejects name of 151 characters`. */
export function tooLong(field: string, length: number, extra?: Extra): InvalidCase {
  return make(
    {
      title: `rejects ${field} of ${characters(length)}`,
      data: { [field]: "x".repeat(length) },
      expect: { errors: { [field]: "too_long" } },
    },
    extra,
  );
}

/** A string of `length` characters, below the minimum. */
export function tooShort(field: string, length: number, extra?: Extra): InvalidCase {
  return make(
    {
      title: `rejects ${field} of ${characters(length)}`,
      data: { [field]: "x".repeat(length) },
      expect: { errors: { [field]: "too_short" } },
    },
    extra,
  );
}

/** A number above the maximum: `rejects price of 1000001`. */
export function tooLarge(field: string, value: number, extra?: Extra): InvalidCase {
  return invalid(field, value, "too_large", extra);
}

/** A number below the minimum: `rejects price of -1`. */
export function tooSmall(field: string, value: number, extra?: Extra): InvalidCase {
  return invalid(field, value, "too_small", extra);
}

/** The value already exists on another record: `rejects duplicate sku`. */
export function duplicate(field: string, extra?: Extra): InvalidCase {
  return make(
    {
      title: `rejects duplicate ${field}`,
      duplicate: [field],
      expect: { errors: { [field]: "duplicate" } },
    },
    extra,
  );
}

/** An id no record has, so the API should report an unknown reference. */
export const UNKNOWN_ID = 2_147_483_647;

/** A UUID no record has: a valid version 4 UUID, so only its absence is wrong. */
export const UNKNOWN_UUID = "00000000-0000-4000-8000-000000000000";

/**
 * An id no record has, of the kind `schema` (an id field's JSON Schema) describes. A UUID
 * matches the field's pattern when it has one, so `z.uuidv7()` gets a version 7 UUID: an API
 * that checks the version must answer "not found", not "invalid".
 */
export function unknownIdFor(schema: JsonSchema | undefined): string | number {
  if (schema?.format !== "uuid") return UNKNOWN_ID;
  if (typeof schema.pattern !== "string") return UNKNOWN_UUID;
  const pattern = new RegExp(schema.pattern, "u");
  const versions = ["4", "7", "1", "2", "3", "5", "6", "8"];
  const ids = versions.map((v) => `00000000-0000-${v}000-8000-000000000000`);
  return ids.find((id) => pattern.test(id)) ?? UNKNOWN_UUID;
}

/**
 * A reference to a record that does not exist: `rejects unknown categoryId`. The id defaults to
 * the largest 32-bit integer. Pass one for other id types, or the field's schema to have one of
 * its kind picked: `unknownReference("ownerId", z.uuidv7())` sends a version 7 UUID. Generated
 * cases pick it from the body's schema.
 */
export function unknownReference(
  field: string,
  id: string | number | StandardSchemaV1 = UNKNOWN_ID,
  extra?: Extra,
): InvalidCase {
  const value = typeof id === "object" ? unknownIdFor(jsonSchemaOf(id)) : id;
  return make(
    {
      title: `rejects unknown ${field}`,
      data: { [field]: value },
      expect: { errors: { [field]: "unknown_reference" } },
    },
    extra,
  );
}

/**
 * Any wrong value, with the kind of error it should cause:
 * `invalid("email", "not-an-email", "invalid_format")` → `rejects email of "not-an-email"`.
 */
export function invalid(
  field: string,
  value: unknown,
  kind: FieldErrorKind = "invalid",
  extra?: Extra,
): InvalidCase {
  return make(
    {
      title: `rejects ${field} of ${JSON.stringify(value)}`,
      data: { [field]: value },
      expect: { errors: { [field]: kind } },
    },
    extra,
  );
}
