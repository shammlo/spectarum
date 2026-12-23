import {
  type Action,
  type JsonSchema,
  type Resource,
  type SchemaField,
  SchemaReadError,
} from "@spectarum/core";
import {
  bodyFieldsOf,
  createFieldsOf,
  fieldsOf,
  hintsOf,
  jsonSchemaOf,
  resolve,
} from "@spectarum/core/internal";
import { type FieldDef, isTextKind } from "./fields.js";

/** Numbers past these are a schema library's integer limits, not the API's rules. */
const SAFE = Number.MAX_SAFE_INTEGER;

/**
 * The fields with what the resource's create schema (or the action's body schema) says of their
 * property, where the field says nothing: a field's own constraint, and `optional()`, win. A
 * schema that is missing, or cannot be read as JSON Schema, changes nothing.
 */
export function withSchema(
  fields: Readonly<Record<string, FieldDef>>,
  source: Resource | Action,
  name: string,
  problems: string[],
): Record<string, FieldDef> {
  let schema: readonly SchemaField[] = [];
  const action = "kind" in source && source.kind === "spectarum.action" ? source : undefined;
  const body = action ? action.body : (source as Resource).operations.create?.body;
  try {
    if (body !== undefined) {
      schema = action
        ? bodyFieldsOf(body, `the body of ${action.name}`)
        : createFieldsOf(source as Resource, name);
    }
  } catch (error) {
    if (!(error instanceof SchemaReadError)) throw error;
  }
  const document = schema.length > 0 ? (jsonSchemaOf(body) ?? {}) : {};
  const out: Record<string, FieldDef> = {};
  for (const [key, def] of Object.entries(fields)) {
    const property = fieldAt(schema, def.property ?? key, document);
    out[key] = property
      ? Object.freeze({ ...def, ...fromSchema(def, property, `fields.${key}`, problems) })
      : def;
  }
  return out;
}

/** The fields whose property the resource's or the action's body marks unique. */
export function uniqueFields(
  fields: Readonly<Record<string, FieldDef>>,
  source: Resource | Action | undefined,
): ReadonlySet<string> {
  const body = source && ("operations" in source ? source.operations.create?.body : source.body);
  if (body === undefined) return new Set();
  let schema: readonly SchemaField[];
  try {
    schema = bodyFieldsOf(body, "the body");
  } catch (error) {
    if (!(error instanceof SchemaReadError)) throw error;
    return new Set();
  }
  const document = jsonSchemaOf(body) ?? {};
  return new Set(
    Object.entries(fields)
      .filter(([key, def]) => fieldAt(schema, def.property ?? key, document)?.hints.unique)
      .map(([key]) => key),
  );
}

/**
 * The schema field a property names: a top-level name, or a dotted path into nested objects and
 * lists, `shippingAddress.city` or `items.0.quantity`. A nested field is as required as its own
 * schema says: the form fills its parent whenever it shows it.
 */
function fieldAt(
  fields: readonly SchemaField[],
  path: string,
  document: JsonSchema,
): SchemaField | undefined {
  const [first, ...rest] = path.split(".");
  let field = fields.find((candidate) => candidate.name === first);
  for (const segment of rest) {
    if (!field) return undefined;
    if (/^\d+$/.test(segment)) {
      const items = field.schema.items;
      if (field.schema.type !== "array" || typeof items !== "object" || items === null) {
        return undefined;
      }
      const item = resolve(items as JsonSchema, document);
      field = {
        name: segment,
        required: field.required,
        nullable: item.nullable,
        schema: item.schema,
        hints: hintsOf(item.schema),
      };
      continue;
    }
    try {
      field = fieldsOf(field.schema, path, document).find(
        (candidate) => candidate.name === segment,
      );
    } catch (error) {
      if (!(error instanceof SchemaReadError)) throw error;
      return undefined;
    }
  }
  return field;
}

function fromSchema(
  def: FieldDef,
  property: SchemaField,
  at: string,
  problems: string[],
): Partial<FieldDef> {
  const s: JsonSchema = property.schema;
  const num = (value: unknown) =>
    typeof value === "number" && Math.abs(value) < SAFE ? value : undefined;
  const changes: Record<string, unknown> = {};
  if (property.required && !property.nullable && !def.required && !def.optional) {
    changes.required = true;
  }
  if (isTextKind(def.kind)) {
    if (def.minLength === undefined && num(s.minLength) !== undefined)
      changes.minLength = s.minLength;
    if (def.maxLength === undefined && num(s.maxLength) !== undefined)
      changes.maxLength = s.maxLength;
    if (def.pattern === undefined && typeof s.pattern === "string") {
      const pattern = schemaPattern(s.pattern);
      if (pattern) changes.pattern = pattern;
      else {
        problems.push(
          `${at}: the resource's schema has the pattern ${JSON.stringify(s.pattern)}, which JavaScript cannot read; give the field its own pattern().`,
        );
      }
    }
  }
  if (def.kind === "number") {
    if (def.min === undefined && num(s.minimum) !== undefined) changes.min = s.minimum;
    if (def.max === undefined && num(s.maximum) !== undefined) changes.max = s.maximum;
    if (def.step === undefined) {
      if (num(s.multipleOf) !== undefined) changes.step = s.multipleOf;
      else if (s.type === "integer") changes.step = 1;
    }
  }
  return changes as Partial<FieldDef>;
}

/**
 * A JSON Schema pattern as a RegExp. JSON Schema reads patterns as Unicode (`\p{L}` is a letter),
 * as the `u` flag does, and so does the data generator; a pattern only older syntax reads falls
 * back to it. `undefined` when neither reads it.
 */
function schemaPattern(source: string): RegExp | undefined {
  for (const flags of ["u", ""]) {
    try {
      return new RegExp(source, flags);
    } catch {
      // Try the next reading.
    }
  }
  return undefined;
}
