import {
  PASSWORD_CLASSES,
  type PasswordClass,
  type PasswordRules,
  passwordLength,
  passwordValue,
} from "../data/password.js";
import {
  bodyFieldsOf,
  fieldsOf,
  type JsonSchema,
  jsonSchemaOf,
  type SchemaField,
} from "../data/schema.js";
import { type BodyUnion, bodyUnionOf } from "../data/union.js";
import { type Action, isAction } from "../resources/action.js";
import { pathParamNames } from "../resources/path.js";
import {
  isDependencyRef,
  isResource,
  type Operation,
  type Resource,
  type ResourceDefinition,
} from "../resources/resource.js";
import {
  blank,
  duplicate,
  type InvalidCase,
  type InvalidExpectation,
  invalid,
  missing,
  tooLarge,
  tooLong,
  tooShort,
  tooSmall,
  unknownIdFor,
  unknownReference,
} from "./invalid.js";

/** Which invalid cases are generated from a body's schema, and what each must answer. */
export interface NegativeOptions {
  /**
   * Only these fields, e.g. `["name", "price"]`. Defaults to every field of the body, nested
   * ones included. A nested field is named by its path, `"address.city"`, and an object's name
   * covers its fields: `["address"]` is the address and everything in it.
   */
  readonly fields?: readonly string[];
  /** Every field but these; `["address"]` leaves out the address and everything in it. */
  readonly except?: readonly string[];
  /** Added to every case's expectation, e.g. `{ status: 422 }`. */
  readonly expect?: Omit<InvalidExpectation, "errors">;
  /** Names the resource in errors. Defaults to the last part of its path. */
  readonly name?: string;
  /**
   * `rejects duplicate email` for each field marked `.meta({ unique: true })`. On for a
   * resource's writes; `false` leaves them out, e.g. for fields unique only to keep tests apart.
   * `{ expect }` replaces their expectation, for an API that answers a duplicate otherwise than
   * a field error: `{ expect: { status: 409, message: /already in use/ } }`.
   */
  readonly duplicates?: boolean | { readonly expect: InvalidExpectation };
  /**
   * `rejects unknown roleId` for each body field `dependsOn` fills (`{ roleId: roles }`). On for
   * a resource's writes; `false` leaves them out. `{ expect }` replaces their expectation, e.g.
   * `{ expect: { status: 404 } }` for an API that answers "not found" with no field.
   */
  readonly references?: boolean | { readonly expect: InvalidExpectation };
}

/** What a resource knows beyond its body's rules, for the cases only it can imply. */
export interface RelatedCases {
  /** Add `rejects duplicate X` for fields marked unique. */
  readonly duplicates?: boolean;
  /** Fields holding another record's id: `rejects unknown X` for each one in the body. */
  readonly references?: readonly string[];
}

/** Which body of a resource the cases come from. */
export type WriteOperation = "create" | "update" | "patch";

/**
 * The invalid cases a body schema implies, one per rule: required fields, lengths, ranges,
 * enums, formats and patterns. For a resource, also `rejects duplicate X` for each field marked
 * `.meta({ unique: true })` and `rejects unknown X` for each field its `dependsOn` fills. Every
 * write with a body (and every action with one) gets them without asking; this is for using
 * them elsewhere.
 *
 * @example
 * negativeCases(products)                         // from create's body
 * negativeCases(products, { operation: "update" }) // from update's
 * negativeCases(changePassword)                   // from an action's
 */
export function negativeCases<TDef extends ResourceDefinition>(
  source: Resource<TDef> | Action<TDef>,
  options: NegativeOptions & { readonly operation?: WriteOperation } = {},
): readonly InvalidCase<TDef>[] {
  if (isAction(source)) {
    if (!source.body) {
      throw new TypeError(`negativeCases(${source.name}): the action has no \`body\`.`);
    }
    return negativeFromSchema(
      source.body,
      `the body of ${source.name}`,
      source.name,
      options,
      false,
    );
  }
  const operation = options.operation ?? "create";
  const name = options.name ?? nameFromPath(source.path);
  const body = source.operations[operation]?.body;
  if (!body) {
    throw new TypeError(
      `negativeCases(${name}): it has no \`${operation}: { body }\` to read the rules from.`,
    );
  }
  return negativeFromSchema(
    body,
    `the ${operation} body of ${name}`,
    name,
    options,
    operation === "patch",
    false,
    relatedOf(source),
  );
}

/**
 * The cases a resource implies beyond its body's rules: duplicates of its unique fields, and
 * unknown ids in the body fields an operation's `dependsOn` map fills with records (the
 * resource's, with the operation's on top; not path parameters, which are no body).
 */
export function relatedOf(resource: Resource, operation: Operation = "create"): RelatedCases {
  const inPath = new Set(pathParamNames(resource.path));
  const fields = new Map<string, unknown>();
  for (const layer of [resource.dependsOn, resource.operations[operation]?.options.dependsOn]) {
    if (typeof layer !== "object" || layer === null) continue;
    for (const [field, value] of Object.entries(layer)) fields.set(field, value);
  }
  return {
    duplicates: true,
    references: [...fields]
      .filter(([field, value]) => field !== "id" && !inPath.has(field) && isRecordSource(value))
      .map(([field]) => field),
  };
}

/** A record of some resource, as opposed to a computed value or `false`. */
function isRecordSource(value: unknown): boolean {
  return isResource(value) || isDependencyRef(value);
}

/**
 * The cases of a body schema. `partial` (patch) leaves out "missing" cases. Returns `[]` for a
 * schema that cannot be read when `lenient`, so cases on by default never fail a suite.
 */
export function negativeFromSchema(
  schema: unknown,
  label: string,
  name: string,
  options: NegativeOptions,
  partial: boolean,
  lenient = false,
  related: RelatedCases = {},
): readonly InvalidCase[] {
  const document = jsonSchemaOf(schema);
  if (lenient && document === undefined) return [];
  const union = document && bodyUnionOf(document);
  const entries: readonly Entry[] = union
    ? unionEntries(union, label)
    : withNested(bodyFieldsOf(schema, label), document as JsonSchema, label).map((field) => ({
        field,
      }));
  const fields = entries.map((entry) => entry.field);
  const known = new Set(fields.map((field) => field.name));
  for (const wanted of [...(options.fields ?? []), ...(options.except ?? [])]) {
    if (!known.has(wanted)) {
      throw new TypeError(
        `negativeCases(${options.name ?? name}): ${label} has no field "${wanted}" (it has: ${[...known].join(", ")}).`,
      );
    }
  }
  // A name covers the fields nested in it: `except: ["address"]` leaves out `address.city` too.
  const covers = (names: readonly string[], field: string) =>
    names.some((name) => field === name || field.startsWith(`${name}.`));
  const cases = entries
    .filter(
      ({ field }) =>
        (options.fields === undefined || covers(options.fields, field.name)) &&
        !covers(options.except ?? [], field.name),
    )
    .flatMap(({ field, branch, own }) => {
      const fieldCases = own ? (own(partial) as InvalidCase[]) : forField(field);
      return branch ? fieldCases.map((c) => inBranch(c, branch)) : fieldCases;
    });
  if (!options.expect) return cases;
  const shared = options.expect;
  return cases.map((c) => ({ ...c, expect: { ...shared, ...c.expect } }));

  function forField(field: SchemaField): InvalidCase[] {
    return [
      ...casesFor(field, partial),
      ...(related.duplicates && options.duplicates !== false && field.hints.unique
        ? [
            expecting(
              duplicate(field.name, {
                ...(field.hints.uniqueScope && { scope: field.hints.uniqueScope }),
              }),
              options.duplicates,
            ),
          ]
        : []),
      ...(options.references !== false && related.references?.includes(field.name)
        ? [expecting(unknownReference(field.name, unknownIdFor(field.schema)), options.references)]
        : []),
    ];
  }
}

/** A field to make cases for; in a union body, the branch it belongs to, if not to all. */
export interface Entry {
  readonly field: SchemaField;
  readonly branch?: { readonly discriminator: string; readonly value: unknown };
  /** Cases of its own instead of the field's rules: the discriminator's. */
  readonly own?: (partial: boolean) => readonly InvalidCase[];
}

/**
 * The fields of a union body. A field every branch has alike gets its cases once; a field of
 * some branches gets them in each, sent with that branch's discriminator. The discriminator
 * itself is required (when every branch requires it) and must be one of the branches' values.
 */
export function unionEntries(union: BodyUnion, label: string): Entry[] {
  const { discriminator, branches } = union;
  const perBranch = branches.map((branch) =>
    withNested(fieldsOf(branch.schema, label), branch.schema, label),
  );
  const same = (name: string) => {
    const shapes = perBranch.map((fields) => {
      const found = fields.find((field) => field.name === name);
      return found && JSON.stringify([found.required, found.schema]);
    });
    return shapes.every((shape) => shape !== undefined && shape === shapes[0]);
  };
  const first = perBranch[0] ?? [];
  const discriminatorField = first.find((field) => field.name === discriminator) as SchemaField;
  const entries: Entry[] = [
    {
      field: discriminatorField,
      own: (partial) => [
        ...(perBranch.every((fields) => fields.find((f) => f.name === discriminator)?.required) &&
        !partial
          ? [missing(discriminator)]
          : []),
        invalid(
          discriminator,
          notIn(
            branches.map((b) => b.value),
            discriminator,
          ),
          "invalid_choice",
          {
            expect: { errors: { [discriminator]: {} } },
          },
        ),
      ],
    },
  ];
  const shared = new Set<string>();
  for (const field of first) {
    if (field.name !== discriminator && same(field.name)) {
      shared.add(field.name);
      entries.push({ field });
    }
  }
  branches.forEach((branch, index) => {
    for (const field of perBranch[index] ?? []) {
      if (field.name === discriminator || shared.has(field.name)) continue;
      entries.push({ field, branch: { discriminator, value: branch.value } });
    }
  });
  return entries;
}

/** A case of one branch: sent with its discriminator, and named after it. */
function inBranch(
  invalidCase: InvalidCase,
  branch: { readonly discriminator: string; readonly value: unknown },
): InvalidCase {
  const { data } = invalidCase;
  const chosen = { [branch.discriminator]: branch.value };
  return {
    ...invalidCase,
    title: `${invalidCase.title} when ${branch.discriminator} is ${String(branch.value)}`,
    data:
      typeof data === "function"
        ? async (context, record) => ({ ...chosen, ...(await data(context, record)) })
        : { ...chosen, ...(data as Readonly<Record<string, unknown>> | undefined) },
  };
}

/** A generated case with the expectation its option states, if it states one. */
function expecting(
  invalidCase: InvalidCase,
  option: boolean | { readonly expect: InvalidExpectation } | undefined,
): InvalidCase {
  return typeof option === "object" ? { ...invalidCase, expect: option.expect } : invalidCase;
}

/** How deep generated cases reach into nested objects: `a.b.c.d`. */
const MAX_NESTING = 4;

/**
 * The fields of a body and of the objects nested in it, by dotted name: `address`, then
 * `address.city`, `address.postalCode`. A nested field is required when its object requires it,
 * so `rejects missing address.city` leaves out the city and keeps the address. Arrays are not
 * entered: how many items a valid body has is not known here.
 */
export function withNested(
  fields: readonly SchemaField[],
  document: JsonSchema,
  label: string,
  prefix = "",
  depth = 1,
): SchemaField[] {
  return fields.flatMap((field) => {
    const named = prefix ? { ...field, name: `${prefix}${field.name}` } : field;
    const { schema } = field;
    const nested =
      depth < MAX_NESTING &&
      typeOf(schema) === "object" &&
      typeof schema.properties === "object" &&
      field.hints.file === undefined;
    if (!nested) return [named];
    const children = fieldsOf(schema, label, document);
    return [named, ...withNested(children, document, label, `${named.name}.`, depth + 1)];
  });
}

/** The cases one field's constraints imply. */
function casesFor(field: SchemaField, partial: boolean): InvalidCase[] {
  const { name, schema } = field;
  const cases: InvalidCase[] = [];
  if (field.required && !partial) cases.push(missing(name));
  // A patch may send one alone: the other is already stored.
  if (!partial) cases.push(...togetherCases(name, field.hints.requiredWith ?? []));
  // A file is checked by the server in ways a schema does not describe.
  if (field.hints.file !== undefined || schema.format === "binary") return cases;
  if (Array.isArray(schema.enum)) {
    cases.push(invalid(name, notIn(schema.enum, name.split(".").at(-1) ?? name), "invalid_choice"));
    return cases;
  }
  const type = typeOf(schema);
  if (field.hints.password) {
    cases.push(...passwordCases(name, schema, field.hints.password));
    return cases;
  }
  if (type === "string") cases.push(...stringCases(name, schema));
  if (type === "number" || type === "integer") cases.push(...numberCases(name, schema));
  return cases;
}

function stringCases(name: string, schema: JsonSchema): InvalidCase[] {
  const cases: InvalidCase[] = [];
  const min = typeof schema.minLength === "number" ? schema.minLength : 0;
  const max = typeof schema.maxLength === "number" ? schema.maxLength : undefined;
  // Backends call an empty string "blank", "required" or "too short": any error on it will do.
  if (min === 1) cases.push(blank(name, { expect: { errors: { [name]: {} } } }));
  else if (min > 1) cases.push(tooShort(name, min - 1));
  if (max !== undefined) cases.push(tooLong(name, max + 1));
  const format = typeof schema.format === "string" ? schema.format : undefined;
  const pattern = typeof schema.pattern === "string" ? new RegExp(schema.pattern, "u") : undefined;
  // Formats and patterns are worded differently on every backend ("Enter a valid email",
  // "SKU must be …"), so these check that the field is rejected, not which kind it reports.
  const anyError = { expect: { errors: { [name]: {} } } };
  if (format !== undefined) {
    cases.push(invalid(name, `not-${article(format)}-${format}`, "invalid_format", anyError));
  } else if (pattern) {
    // A value of a valid length, so the API reports the pattern and not the length.
    const length = Math.max(min, Math.min(max ?? 3, 3));
    const value = ["!", "-", " ", "x"].map((c) => c.repeat(length)).find((v) => !pattern.test(v));
    if (value !== undefined) cases.push(invalid(name, value, "invalid_format", anyError));
  }
  return cases;
}

/**
 * `rejects latitude without longitude`: the payload as built, with the field and without its
 * partner. Which of the two an API names in its error varies, so any 4xx will do.
 */
function togetherCases(name: string, partners: readonly string[]): InvalidCase[] {
  const prefix = name.includes(".") ? name.slice(0, name.lastIndexOf(".") + 1) : "";
  return partners.map((partner) => ({
    title: `rejects ${name} without ${prefix}${partner}`,
    without: [`${prefix}${partner}`],
    expect: {},
  }));
}

const CLASS_NAMES: Readonly<Record<PasswordClass, string>> = {
  uppercase: "an uppercase letter",
  lowercase: "a lowercase letter",
  digits: "a digit",
  symbols: "a symbol",
};

/**
 * A password that breaks one rule and keeps the others: too short, too long, and without each
 * kind of character it needs. APIs word these their own way, so any error on the field will do.
 */
function passwordCases(name: string, schema: JsonSchema, stated: PasswordRules): InvalidCase[] {
  const rules: PasswordRules = {
    ...(typeof schema.minLength === "number" && { minLength: schema.minLength }),
    ...(typeof schema.maxLength === "number" && { maxLength: schema.maxLength }),
    ...stated,
  };
  try {
    passwordLength(rules);
  } catch (error) {
    throw new RangeError(`${name}: ${(error as Error).message}`);
  }
  const anyError = { expect: { errors: { [name]: {} } } };
  const cases: InvalidCase[] = [];
  const min = rules.minLength ?? 0;
  if (min === 1) cases.push(blank(name, anyError));
  else if (min > 1) {
    const value = passwordValue(rules, { length: min - 1 });
    cases.push(
      invalid(name, value, "too_short", {
        ...anyError,
        title: `rejects ${name} of ${min - 1} characters`,
      }),
    );
  }
  if (rules.maxLength !== undefined) {
    const length = rules.maxLength + 1;
    const value = passwordValue(rules, { length });
    cases.push(
      invalid(name, value, "too_long", {
        ...anyError,
        title: `rejects ${name} of ${length} characters`,
      }),
    );
  }
  for (const kind of PASSWORD_CLASSES) {
    if (!rules[kind]) continue;
    const value = passwordValue(rules, { without: kind });
    const title = `rejects ${name} without ${CLASS_NAMES[kind]}`;
    cases.push(invalid(name, value, "invalid_format", { ...anyError, title }));
  }
  return cases;
}

/** zod's `z.int()` bounds: no real limit, so no case. */
export const UNBOUNDED = Number.MAX_SAFE_INTEGER;

function numberCases(name: string, schema: JsonSchema): InvalidCase[] {
  const cases: InvalidCase[] = [];
  // One past a bound: by `multipleOf` where there is one, so the value fails only the range.
  const step = typeof schema.multipleOf === "number" ? schema.multipleOf : 1;
  const bounded = (value: unknown): value is number =>
    typeof value === "number" && Math.abs(value) < UNBOUNDED;
  if (bounded(schema.exclusiveMinimum)) cases.push(tooSmall(name, schema.exclusiveMinimum));
  else if (bounded(schema.minimum)) cases.push(tooSmall(name, round(schema.minimum - step)));
  if (bounded(schema.exclusiveMaximum)) cases.push(tooLarge(name, schema.exclusiveMaximum));
  else if (bounded(schema.maximum)) cases.push(tooLarge(name, round(schema.maximum + step)));
  return cases;
}

/** A value outside an enum: `"not-a-status"` for strings, one past the largest for numbers. */
function notIn(values: readonly unknown[], name: string): unknown {
  if (values.every((value) => typeof value === "number")) {
    return Math.max(...(values as number[])) + 1;
  }
  let value = `not-${article(name)}-${name}`;
  while (values.includes(value)) value += "-x";
  return value;
}

/** `a` or `an`, by how the word sounds: an email, an ipv4, a uuid, a uri, a date. */
function article(word: string): string {
  return /^(?:[aeio]|u(?!ni|si|u|sa|r))/i.test(word) && !/^(?:one|eu)/i.test(word) ? "an" : "a";
}

export function typeOf(schema: JsonSchema): string | undefined {
  const type = Array.isArray(schema.type) ? schema.type.find((t) => t !== "null") : schema.type;
  return typeof type === "string" ? type : undefined;
}

/** Removes float noise: `0.1 + 0.2` → `0.3`. */
export function round(value: number): number {
  return Number(value.toPrecision(12));
}

/** `/orders/:orderId/items` → `items`. */
function nameFromPath(path: string): string {
  return (
    path
      .split("/")
      .filter((part) => part && !part.startsWith(":"))
      .at(-1) ?? path
  );
}
