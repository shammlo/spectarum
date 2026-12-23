import { type Document, isObject, type Json } from "./document.js";

/** How a schema is written: for what is sent, or for what comes back. */
export interface CodeOptions {
  readonly document: Document;
  /** `body` leaves out read-only fields, `response` write-only ones. */
  readonly side: "body" | "response";
  /** The names the tests use for the API's: `created_at` as `createdAt`, on a platform that re-keys. */
  readonly rename: (name: string) => string;
}

/**
 * How deep a schema is written; below that, any value will do. Less deep when the code grows past
 * what anyone would read: an order's customer's invoices, each with its own order.
 */
const DEPTHS = [6, 4, 3, 2, 1];
const READABLE = 12_000;

/** An object schema's fields after `allOf` is merged, or `undefined` for anything else. */
export function fieldsOf(
  schema: unknown,
  options: CodeOptions,
): ReadonlyMap<string, Field> | undefined {
  const merged = merge(schema, options.document);
  if (!isObject(merged.properties)) return undefined;
  const required = new Set(Array.isArray(merged.required) ? merged.required : []);
  const fields = new Map<string, Field>();
  for (const [name, value] of Object.entries(merged.properties)) {
    const field = merge(value, options.document);
    if (options.side === "body" ? field.readOnly === true : field.writeOnly === true) continue;
    fields.set(options.rename(name), {
      schema: field,
      source: value,
      required: required.has(name),
    });
  }
  return fields;
}

export interface Field {
  /** With references followed. */
  readonly schema: Json;
  /** As the document has it. */
  readonly source: unknown;
  readonly required: boolean;
}

/** The schema as Zod code, `indent` levels in. */
export function zodCode(schema: unknown, options: CodeOptions, indent = 0): string {
  let code = "";
  for (const depth of DEPTHS) {
    code = write(schema, { ...options, depth }, indent, []);
    if (code.length <= READABLE) break;
  }
  return code;
}

type Writing = CodeOptions & { readonly depth: number };

/** `open` holds the references being written, so one that holds itself ends. */
function write(source: unknown, options: Writing, indent: number, open: readonly string[]): string {
  const { document } = options;
  const refs = refsOf(source);
  if (refs.some((ref) => open.includes(ref)) || open.length > options.depth) return "zod.unknown()";
  const seen = [...open, ...(refs.length > 0 ? refs : [""])];
  const schema = merge(source, document);
  const inner = (value: unknown, more = 0) => write(value, options, indent + more, seen);

  const choices = [schema.oneOf, schema.anyOf].find(Array.isArray) as unknown[] | undefined;
  if (choices && !isObject(schema.properties)) {
    const real = choices.filter((choice) => merge(choice, document).type !== "null");
    const nullable = real.length < choices.length || schema.nullable === true;
    const written = [...new Set(real.map((choice) => inner(choice)))];
    const tag = discriminatorOf(schema, options);
    const code =
      written.length <= 1
        ? (written[0] ?? "zod.null()")
        : tag !== undefined &&
            written.length === real.length &&
            real.every((c) => hasLiteral(c, tag, options))
          ? `zod.discriminatedUnion(${quote(tag)}, [${written.join(", ")}])`
          : `zod.union([${written.join(", ")}])`;
    return nullable ? nullish(code) : code;
  }

  const types = (Array.isArray(schema.type) ? schema.type : [schema.type]).filter(
    (type) => type !== "null",
  );
  const nullable =
    schema.nullable === true || (Array.isArray(schema.type) && schema.type.includes("null"));
  const code =
    schema.const !== undefined
      ? literal([schema.const])
      : Array.isArray(schema.enum)
        ? enumCode(schema.enum.filter((value) => value !== null))
        : types.length > 1
          ? `zod.union([${types.map((type) => inner({ ...schema, type, nullable: false })).join(", ")}])`
          : ofType(types[0] ?? guessType(schema), schema, options, indent, inner);
  const listsNull = Array.isArray(schema.enum) && schema.enum.includes(null);
  return nullable || listsNull ? nullish(code) : code;
}

const nullish = (code: string) =>
  code === "zod.unknown()" || code === "zod.null()" ? code : `${code}.nullable()`;

/** Schemas often leave the type out when a keyword says it. */
function guessType(schema: Json): string | undefined {
  if (isObject(schema.properties) || schema.additionalProperties !== undefined) return "object";
  if (schema.items !== undefined) return "array";
  return undefined;
}

function ofType(
  type: unknown,
  schema: Json,
  options: Writing,
  indent: number,
  inner: (value: unknown, more?: number) => string,
): string {
  switch (type) {
    case "string":
      return stringCode(schema, options);
    case "integer":
      return `zod.int()${bounds(schema)}`;
    case "number":
      return `zod.number()${bounds(schema)}`;
    case "boolean":
      return "zod.boolean()";
    case "null":
      return "zod.null()";
    case "array": {
      const limits = `${rule("min", schema.minItems)}${rule("max", schema.maxItems)}`;
      return `zod.array(${inner(schema.items)})${limits}`;
    }
    case "object": {
      const fields = fieldsOf(schema, options);
      if (fields && fields.size > 0) {
        const pad = "  ".repeat(indent + 1);
        const lines = [...fields].map(
          ([name, { source, required }]) =>
            `${pad}${key(name)}: ${inner(source, 1)}${required ? "" : ".optional()"},\n`,
        );
        return `zod.object({\n${lines.join("")}${"  ".repeat(indent)}})`;
      }
      const values = isObject(schema.additionalProperties)
        ? inner(schema.additionalProperties)
        : "zod.unknown()";
      return `zod.record(zod.string(), ${values})`;
    }
    default:
      return "zod.unknown()";
  }
}

function stringCode(schema: Json, { side }: CodeOptions): string {
  const length = `${rule("min", schema.minLength)}${rule("max", schema.maxLength)}`;
  switch (schema.format) {
    case "binary":
      return "zod.file()";
    case "email":
      return `zod.email()${length}`;
    case "uuid":
      return "zod.uuid()";
    case "date":
      return "zod.iso.date()";
    case "date-time":
      // With any offset, or none: APIs write `+00:00` as often as `Z`.
      return side === "body"
        ? "zod.iso.datetime()"
        : "zod.iso.datetime({ offset: true, local: true })";
    case "uri":
    case "url":
      return `zod.url()${length}`;
  }
  return `zod.string()${length}${pattern(schema.pattern)}`;
}

/** A pattern JavaScript cannot read (`(?i)…`, written for another language) is left out. */
function pattern(value: unknown): string {
  if (typeof value !== "string") return "";
  try {
    return `.regex(${new RegExp(value)})`;
  } catch {
    return "";
  }
}

function bounds(schema: Json): string {
  // OpenAPI 3.0 has `exclusiveMinimum: true` beside `minimum`; 3.1 has the number itself.
  const { minimum, maximum, exclusiveMinimum, exclusiveMaximum, multipleOf } = schema;
  return [
    exclusiveMinimum === true ? rule("gt", minimum) : rule("min", minimum),
    exclusiveMaximum === true ? rule("lt", maximum) : rule("max", maximum),
    rule("gt", exclusiveMinimum),
    rule("lt", exclusiveMaximum),
    rule("multipleOf", multipleOf),
  ].join("");
}

const rule = (name: string, value: unknown) =>
  typeof value === "number" && Number.isFinite(value) ? `.${name}(${value})` : "";

function enumCode(values: readonly unknown[]): string {
  if (values.length === 0) return "zod.unknown()";
  return values.every((value) => typeof value === "string")
    ? `zod.enum([${values.map(quote).join(", ")}])`
    : literal(values);
}

function literal(values: readonly unknown[]): string {
  if (values.some((value) => typeof value === "object" && value !== null)) return "zod.unknown()";
  const written = values.map((value) => JSON.stringify(value));
  return written.length === 1
    ? `zod.literal(${written[0]})`
    : `zod.literal([${written.join(", ")}])`;
}

/** The references a schema goes through before its own keywords. */
function refsOf(schema: unknown): string[] {
  if (!isObject(schema)) return [];
  const own = typeof schema.$ref === "string" ? [schema.$ref] : [];
  const parts = Array.isArray(schema.allOf) ? schema.allOf : [];
  if (own.length === 0 && parts.length === 0) return [];
  return [
    ...own,
    ...parts.flatMap((part) =>
      isObject(part) && typeof part.$ref === "string" ? [part.$ref] : [],
    ),
  ];
}

/** The schema with its references followed and its `allOf` made one: fields and rules together. */
export function merge(source: unknown, document: Document, depth = 0): Json {
  const schema = document.resolve(source);
  if (!Array.isArray(schema.allOf) || depth > 20) return schema;
  const { allOf, ...own } = schema;
  let merged: Json = {};
  for (const part of [...allOf.map((each) => merge(each, document, depth + 1)), own]) {
    const properties = { ...(merged.properties as Json), ...(part.properties as Json) };
    const required = [merged.required, part.required].flatMap((list) =>
      Array.isArray(list) ? list : [],
    );
    merged = {
      ...merged,
      ...part,
      ...(Object.keys(properties).length > 0 && { properties }),
      ...(required.length > 0 && { required }),
    };
  }
  return merged;
}

function discriminatorOf(schema: Json, { rename }: CodeOptions): string | undefined {
  const name = isObject(schema.discriminator) ? schema.discriminator.propertyName : undefined;
  return typeof name === "string" ? rename(name) : undefined;
}

/** Whether each branch says which one it is: Zod needs the value, not only the field's name. */
function hasLiteral(branch: unknown, tag: string, options: CodeOptions): boolean {
  const field = fieldsOf(branch, options)?.get(tag);
  return (
    field?.required === true &&
    (field.schema.const !== undefined || Array.isArray(field.schema.enum))
  );
}

export const quote = (value: unknown) => JSON.stringify(value);
export const key = (name: string) => (/^[A-Za-z_$][\w$]*$/.test(name) ? name : quote(name));
