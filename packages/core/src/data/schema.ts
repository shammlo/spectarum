import type { Resource } from "../resources/resource.js";
import { type PasswordRules, passwordRulesOf } from "./password.js";

/** A JSON Schema node, as read from a schema library. */
export type JsonSchema = Readonly<Record<string, unknown>>;

/**
 * How to fill one field, written in the schema: `z.string().meta({ faker: "person.firstName" })`.
 * `x-spectarum-…` keywords work too, for libraries that only pass `x-` keywords through.
 */
export interface DataHints {
  /** A faker generator by path, e.g. `"person.firstName"` (needs `@faker-js/faker`). */
  readonly faker?: string;
  /** Always this value. */
  readonly static?: unknown;
  /**
   * A run-unique value (`unique()`); a string is its label, e.g. `"sku"`. Unique within a parent
   * only: `{ scope: "warehouseId" }` (with an optional `label`), so a duplicate case copies the
   * value from a record that shares those fields.
   */
  readonly unique?: boolean | string;
  /** The fields a unique value is unique within, from `unique: { scope }`. */
  readonly uniqueScope?: readonly string[];
  /**
   * Sibling fields that must be sent with this one, though each is optional on its own:
   * `latitude: z.number().optional().meta({ requiredWith: "longitude" })`. Each gets a case
   * that sends this field without it.
   */
  readonly requiredWith?: readonly string[];
  /** A small valid file of this kind, sent as multipart: `"image"`, `"pdf"`, `"text"`. */
  readonly file?: string;
  /**
   * A password with these rules (`true` for the defaults): generated to meet them, and each
   * rule gets an invalid case. Write it with `password()` from `@spectarum/data`.
   */
  readonly password?: PasswordRules;
  /**
   * A phone number's shape: digits after `prefix`, `length` characters in all. Shapes generated
   * values only; the schema's own pattern still gives the invalid cases. Write it with `phone()`
   * from `@spectarum/data`.
   */
  readonly phone?: PhoneShape;
}

/** How a generated phone number looks: `{ prefix: "7", length: 10 }` makes `7` + 9 digits. */
export interface PhoneShape {
  /** What it starts with, e.g. `"7"` for an Iraqi mobile, `"07"`, or `"+9647"`. */
  readonly prefix?: string;
  /** Its length, prefix included. Defaults to 10. */
  readonly length?: number;
  /** Unique within the run, as the `unique` hint (a string is its label). */
  readonly unique?: boolean | string;
}

/** One field of an object schema, normalized. */
export interface SchemaField {
  /** The field's name. */
  readonly name: string;
  /** The schema requires the field. */
  readonly required: boolean;
  /** `null` is a valid value (`.nullable()`). */
  readonly nullable: boolean;
  /** The field's own schema, with `$ref` and nullable wrappers resolved. */
  readonly schema: JsonSchema;
  /** How to make the field's value: its `faker`, `unique` and other hints. */
  readonly hints: DataHints;
}

/** Something that can describe itself as JSON Schema: the Standard JSON Schema interface. */
interface StandardJsonSchema {
  readonly "~standard": {
    readonly vendor: string;
    readonly jsonSchema?: {
      input(options: { target: string }): Record<string, unknown>;
    };
  };
}

/** A schema cannot be read as JSON Schema, or is not an object schema. */
export class SchemaReadError extends Error {
  /** Always `"SchemaReadError"`. */
  override readonly name = "SchemaReadError";
}

/**
 * The JSON Schema of what a schema accepts (its input side), or `undefined` when the library does
 * not implement Standard JSON Schema (zod ≥ 4.2 and arktype do).
 */
export function jsonSchemaOf(schema: unknown): JsonSchema | undefined {
  const standard = (schema as Partial<StandardJsonSchema> | null)?.["~standard"];
  if (!standard?.jsonSchema) return undefined;
  return standard.jsonSchema.input({ target: "draft-2020-12" });
}

/**
 * The top-level fields a body may have, or `undefined` when any field may be sent: the schema
 * allows extra properties, is not one object (a union), or cannot be read as JSON Schema (a
 * library without Standard JSON Schema, or a field such as `z.date()` that JSON Schema cannot
 * describe). `dependsOn` fills a key in a body only when the body has it.
 */
export function bodyKeysOf(schema: unknown): ReadonlySet<string> | undefined {
  let document: JsonSchema | undefined;
  try {
    document = jsonSchemaOf(schema);
  } catch {
    return undefined;
  }
  const properties = document?.properties;
  if (typeof properties !== "object" || properties === null) return undefined;
  if (document?.additionalProperties !== undefined && document.additionalProperties !== false) {
    return undefined;
  }
  return new Set(Object.keys(properties));
}

/**
 * The fields a resource's create payload has, read from `create.body`. Throws a
 * `SchemaReadError` that says what to do when there is nothing to read.
 */
export function createFieldsOf(resource: Resource, name: string): readonly SchemaField[] {
  const schema = resource.operations.create?.body;
  if (!schema) {
    throw new SchemaReadError(
      `${name} has no \`create: { body }\` to generate data from. Add one, or give it a \`sample\`.`,
    );
  }
  return bodyFieldsOf(schema, `the create body of ${name}`);
}

/**
 * The fields of a body schema (an action's, say), named `label` in errors. Throws a
 * `SchemaReadError` when the schema cannot be read as JSON Schema.
 */
export function bodyFieldsOf(schema: unknown, label: string): readonly SchemaField[] {
  const json = jsonSchemaOf(schema);
  if (!json) {
    const vendor = (schema as Partial<StandardJsonSchema>)["~standard"]?.vendor ?? "this library";
    throw new SchemaReadError(
      `${capitalize(label)} (${vendor}) cannot be read as JSON Schema. Use a library with Standard JSON Schema (zod ≥ 4.2, arktype), or write its cases by hand.`,
    );
  }
  return fieldsOf(json, capitalize(label));
}

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * The fields of an object JSON Schema, with references and nullable wrappers resolved. For a
 * nested object, pass the document it comes from as `root`, so its references resolve.
 */
export function fieldsOf(
  json: JsonSchema,
  label = "The schema",
  document: JsonSchema = json,
): readonly SchemaField[] {
  const root = resolve(json, document);
  if (root.schema.type !== "object" || typeof root.schema.properties !== "object") {
    throw new SchemaReadError(`${label} is not an object schema, so it has no fields to fill.`);
  }
  const required = new Set(
    Array.isArray(root.schema.required) ? (root.schema.required as string[]) : [],
  );
  return Object.entries(root.schema.properties as Record<string, JsonSchema>).map(
    ([name, node]) => {
      const { schema, nullable } = resolve(node, document);
      return { name, required: required.has(name), nullable, schema, hints: hintsOf(schema) };
    },
  );
}

/**
 * Follows `$ref` into `$defs` and unwraps "this or null" (`anyOf`/`oneOf` with a null branch,
 * `type: [T, "null"]`), so callers see one plain schema and a `nullable` flag.
 */
export function resolve(
  node: JsonSchema,
  root: JsonSchema,
  seen: ReadonlySet<string> = new Set(),
): { readonly schema: JsonSchema; readonly nullable: boolean } {
  const ref = node.$ref;
  if (typeof ref === "string") {
    if (seen.has(ref)) return { schema: {}, nullable: true }; // recursive: stop here
    const target = refTarget(ref, root);
    const { $ref: _ref, ...rest } = node;
    const inner = resolve({ ...target, ...rest }, root, new Set([...seen, ref]));
    return inner;
  }
  for (const key of ["anyOf", "oneOf"] as const) {
    const branches = node[key];
    if (!Array.isArray(branches)) continue;
    const others = (branches as JsonSchema[]).filter((branch) => branch.type !== "null");
    if (others.length === 1 && others.length < branches.length) {
      const { [key]: _branches, ...rest } = node;
      const inner = resolve({ ...(others[0] as JsonSchema), ...rest }, root, seen);
      return { schema: inner.schema, nullable: true };
    }
  }
  if (Array.isArray(node.type) && node.type.includes("null")) {
    const types = (node.type as string[]).filter((type) => type !== "null");
    return { schema: { ...node, type: types.length === 1 ? types[0] : types }, nullable: true };
  }
  return { schema: node, nullable: false };
}

function refTarget(ref: string, root: JsonSchema): JsonSchema {
  if (ref === "#") return root;
  if (!ref.startsWith("#/")) throw new SchemaReadError(`Unsupported $ref "${ref}".`);
  let target: unknown = root;
  for (const part of ref.slice(2).split("/")) {
    const key = part.replaceAll("~1", "/").replaceAll("~0", "~");
    target = (target as Record<string, unknown> | undefined)?.[key];
  }
  if (typeof target !== "object" || target === null) {
    throw new SchemaReadError(`$ref "${ref}" points at nothing.`);
  }
  return target as JsonSchema;
}

/** The hints on a schema node, from `.meta({ … })` or `x-spectarum-…` keywords. */
export function hintsOf(node: JsonSchema): DataHints {
  const read = (key: string): unknown => node[key] ?? node[`x-spectarum-${key}`];
  const faker = read("faker");
  const rawUnique = read("unique");
  const scoped =
    typeof rawUnique === "object" && rawUnique !== null && !Array.isArray(rawUnique)
      ? (rawUnique as { label?: unknown; scope?: unknown })
      : undefined;
  const rawPhone = read("phone");
  const phone =
    rawPhone === true
      ? {}
      : typeof rawPhone === "object" && rawPhone !== null && !Array.isArray(rawPhone)
        ? (rawPhone as PhoneShape)
        : undefined;
  const unique = scoped
    ? typeof scoped.label === "string"
      ? scoped.label
      : true
    : (rawUnique ?? phone?.unique);
  const scope = scoped?.scope;
  const uniqueScope =
    typeof scope === "string"
      ? [scope]
      : Array.isArray(scope)
        ? scope.filter((name): name is string => typeof name === "string")
        : [];
  const file = read("file");
  const password = passwordRulesOf(read("password"));
  const rawWith = read("requiredWith");
  const requiredWith = (
    typeof rawWith === "string" ? [rawWith] : Array.isArray(rawWith) ? rawWith : []
  ).filter((name): name is string => typeof name === "string" && name !== "");
  const hasStatic = "static" in node || "x-spectarum-static" in node;
  return {
    ...(typeof faker === "string" && { faker }),
    ...(hasStatic && { static: read("static") }),
    ...((unique === true || typeof unique === "string") && { unique }),
    ...(uniqueScope.length > 0 && { uniqueScope }),
    ...(typeof file === "string" && { file }),
    ...(password !== undefined && { password }),
    ...(requiredWith.length > 0 && { requiredWith }),
    ...(phone !== undefined && { phone }),
  };
}

/**
 * The paths of fields `value` has that `schema` (JSON Schema) does not describe, for strict
 * response checks. An object whose schema allows extra properties, or describes none, may hold
 * any; a union is satisfied by its branch with the fewest extras.
 */
export function extraFields(
  value: unknown,
  schema: unknown,
  path: PropertyKey[] = [],
): PropertyKey[][] {
  if (typeof schema !== "object" || schema === null) return [];
  const node = schema as JsonSchema & Record<string, unknown>;
  for (const key of ["anyOf", "oneOf"] as const) {
    const branches = node[key];
    if (Array.isArray(branches) && branches.length > 0) {
      const found = branches.map((branch) => extraFields(value, branch, path));
      return found.reduce((fewest, next) => (next.length < fewest.length ? next : fewest));
    }
  }
  if (Array.isArray(node.allOf)) {
    // Each part describes some fields; only a field none of them describes is extra.
    const parts = node.allOf.map((part) => extraFields(value, part, path));
    const named = parts.map((part) => new Set(part.map((at) => JSON.stringify(at.map(String)))));
    return (parts[0] ?? []).filter((at) =>
      named.every((set) => set.has(JSON.stringify(at.map(String)))),
    );
  }
  if (Array.isArray(value)) {
    const items = node.items;
    return value.flatMap((item, index) => extraFields(item, items, [...path, index]));
  }
  if (typeof value !== "object" || value === null) return [];
  const properties = node.properties as Record<string, unknown> | undefined;
  if (typeof properties !== "object" || properties === null) return [];
  const extra: PropertyKey[][] = [];
  const open = node.additionalProperties !== undefined && node.additionalProperties !== false;
  for (const [key, inner] of Object.entries(value)) {
    if (Object.hasOwn(properties, key))
      extra.push(...extraFields(inner, properties[key], [...path, key]));
    else if (!open) extra.push([...path, key]);
  }
  return extra;
}
