import { type Document, isObject, type Json } from "./document.js";

/** One way an answer differs from what the document says of it. */
export interface Difference {
  /** Where in the body: `data[].price`; empty for the body itself. */
  readonly at: string;
  readonly what: string;
  /**
   * A field the document does not mention. OpenAPI allows it unless the schema says
   * `additionalProperties: false`, so it is told apart from what contradicts the document.
   */
  readonly extra: boolean;
}

const FORMATS: Readonly<Record<string, RegExp>> = {
  "date-time": /^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:?\d\d)$/i,
  date: /^\d{4}-\d\d-\d\d$/,
  uuid: /^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/i,
};

/**
 * Compares a body with its schema. Every row of a list is read, and a difference is told once,
 * whichever rows have it. Values are never quoted but for an enum's: a body may hold private data.
 */
export function differences(
  body: unknown,
  schema: Json,
  resolve: Document["resolve"],
): readonly Difference[] {
  const found = new Map<string, Difference>();
  for (const each of compare(body, schema, "", resolve, 0)) {
    found.set(`${each.at} ${each.what}`, each);
  }
  return [...found.values()];
}

function compare(
  value: unknown,
  given: unknown,
  at: string,
  resolve: Document["resolve"],
  depth: number,
): Difference[] {
  if (depth > 40) return [];
  const schema = merged(given, resolve);
  const differs = (what: string): Difference[] => [{ at, what, extra: false }];
  const deeper = (next: unknown, under: unknown, where: string) =>
    compare(next, under, where, resolve, depth + 1);

  const types = typesOf(schema);
  const branches = [schema.oneOf, schema.anyOf].flatMap((list) =>
    Array.isArray(list) && list.length > 0 ? [list as readonly unknown[]] : [],
  );
  if (value === null) {
    const allowed =
      types === undefined
        ? branches.length === 0 || branches.some((list) => list.some(takesNull(resolve)))
        : types.includes("null");
    return allowed || schema.enum?.includes(null)
      ? []
      : differs(`is null; the document says ${nameOf(types, "a value")}`);
  }
  if (types !== undefined && !types.some((type) => isOf(value, type))) {
    return differs(`is ${typeOf(value)}; the document says ${nameOf(types)}`);
  }
  if (schema.enum !== undefined && !schema.enum.some((each) => same(each, value))) {
    return differs(
      `is ${JSON.stringify(value)}; the document has only ${schema.enum.map((each) => JSON.stringify(each)).join(", ")}`,
    );
  }

  const result: Difference[] = [];
  /** The fields a branch of `oneOf` or `anyOf` has: beside this schema's own, they are known too. */
  const known = new Set(Object.keys(schema.properties));
  let open = schema.open;
  for (const list of branches) {
    const tried = list.map((branch) => ({
      branch: merged(branch, resolve),
      problems: deeper(value, branch, at),
    }));
    const wrong = (problems: readonly Difference[]) => problems.filter(({ extra }) => !extra);
    const best = tried.reduce((a, b) =>
      wrong(b.problems).length < wrong(a.problems).length ||
      (wrong(b.problems).length === wrong(a.problems).length &&
        b.problems.length < a.problems.length)
        ? b
        : a,
    );
    for (const key of Object.keys(best.branch.properties)) known.add(key);
    open ||= best.branch.open;
    // This schema's own fields are not the branch's to know of.
    result.push(
      ...best.problems.filter(
        ({ at: where, extra }) =>
          !extra || !(where.slice(at.length).replace(/^\./, "") in schema.properties),
      ),
    );
  }
  if (typeof value === "string" && typeof schema.format === "string") {
    const format = FORMATS[schema.format];
    if (format && !format.test(value)) {
      result.push(...differs(`is text of another form; the document says a ${schema.format}`));
    }
  }
  if (Array.isArray(value)) {
    if (schema.items !== undefined) {
      for (const row of value) result.push(...deeper(row, schema.items, `${at}[]`));
    }
  } else if (isObject(value)) {
    const under = (key: string) => (at === "" ? key : `${at}.${key}`);
    for (const key of schema.required) {
      const writeOnly = resolve(schema.properties[key]).writeOnly === true;
      if (!(key in value) && !writeOnly) {
        result.push({ at: under(key), what: "is missing; the document requires it", extra: false });
      }
    }
    for (const [key, own] of Object.entries(value)) {
      const property = schema.properties[key];
      if (property !== undefined) {
        if (resolve(property).writeOnly === true) {
          const what = "is sent back; the document says it is only written";
          result.push({ at: under(key), what, extra: false });
        } else result.push(...deeper(own, property, under(key)));
      } else if (isObject(schema.additional)) {
        result.push(...deeper(own, schema.additional, `${at}{}`));
      } else if (!open && known.size > 0 && !known.has(key)) {
        const closed = schema.additional === false;
        const what = closed
          ? "is not in the document, which allows no other fields"
          : "is not in the document";
        result.push({ at: under(key), what, extra: !closed });
      }
    }
  }
  return result;
}

interface Merged {
  readonly type?: unknown;
  readonly nullable: boolean;
  readonly enum?: readonly unknown[];
  readonly format?: unknown;
  readonly items?: unknown;
  readonly properties: Json;
  readonly required: readonly string[];
  /** `additionalProperties`, when it is `false` or a schema. */
  readonly additional?: unknown;
  /** Any other field is expected: `additionalProperties: true`. */
  readonly open: boolean;
  readonly oneOf?: unknown;
  readonly anyOf?: unknown;
}

/** A schema with its `allOf` in it. */
function merged(given: unknown, resolve: Document["resolve"], depth = 0): Merged {
  const schema = resolve(given);
  const parts = Array.isArray(schema.allOf) && depth < 20 ? schema.allOf : [];
  const inner = parts.map((part) => merged(part, resolve, depth + 1));
  const first = (key: keyof Merged) => inner.map((part) => part[key]).find((v) => v !== undefined);
  const list = (value: unknown) => (Array.isArray(value) ? value : undefined);
  const values =
    list(schema.enum) ??
    ("const" in schema ? [schema.const] : (first("enum") as readonly unknown[] | undefined));
  const additional = schema.additionalProperties;
  return {
    type: schema.type ?? first("type"),
    nullable: schema.nullable === true || inner.some((part) => part.nullable),
    ...(values && { enum: values }),
    format: schema.format ?? first("format"),
    items: schema.items ?? first("items"),
    properties: Object.assign(
      {},
      ...inner.map((part) => part.properties),
      isObject(schema.properties) ? schema.properties : {},
    ),
    required: [
      ...new Set([
        ...inner.flatMap((part) => part.required),
        ...((list(schema.required) ?? []) as string[]),
      ]),
    ],
    additional:
      additional === false || (isObject(additional) && Object.keys(additional).length > 0)
        ? additional
        : first("additional"),
    open:
      additional === true ||
      (isObject(additional) && Object.keys(additional).length === 0) ||
      inner.some((part) => part.open),
    oneOf: schema.oneOf ?? first("oneOf"),
    anyOf: schema.anyOf ?? first("anyOf"),
  };
}

/** The types a schema takes, `null` among them (3.0's `nullable`), or `undefined` for any. */
function typesOf(schema: Merged): readonly string[] | undefined {
  const { type, nullable } = schema;
  const types = Array.isArray(type) ? type.map(String) : typeof type === "string" ? [type] : [];
  if (types.length > 0) return nullable ? [...types, "null"] : types;
  return !nullable && Object.keys(schema.properties).length > 0 ? ["object"] : undefined;
}

const takesNull = (resolve: Document["resolve"]) => (branch: unknown) => {
  const schema = merged(branch, resolve);
  return schema.nullable || (typesOf(schema)?.includes("null") ?? false);
};

function isOf(value: unknown, type: string): boolean {
  if (type === "integer") return Number.isInteger(value);
  if (type === "array") return Array.isArray(value);
  if (type === "object") return isObject(value);
  return typeof value === type;
}

function typeOf(value: unknown): string {
  if (Array.isArray(value)) return "a list";
  if (typeof value === "number") return Number.isInteger(value) ? "an integer" : "a number";
  if (typeof value === "string") {
    return value.trim() !== "" && Number.isFinite(Number(value)) ? "a number in quotes" : "text";
  }
  return NAMES[typeof value] ?? typeof value;
}

const NAMES: Readonly<Record<string, string>> = {
  integer: "an integer",
  number: "a number",
  string: "text",
  boolean: "true or false",
  array: "a list",
  object: "an object",
  null: "null",
};

const nameOf = (types: readonly string[] | undefined, any = "any value") =>
  types?.map((type) => NAMES[type] ?? type).join(" or ") ?? any;

const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);
