import { jsonSchemaOf } from "../data/schema.js";
import { toSnakeCase } from "../http/case.js";
import type { HttpMethod } from "../http/transport.js";
import type { ItemOf } from "../resources/client.js";
import type { ListMeta, ListParams } from "../resources/options.js";
import { joinPath } from "../resources/path.js";
import type {
  FilterKind,
  FilterOptions,
  Resource,
  ResourceDefinition,
  TableOptions,
} from "../resources/resource.js";
import type { ListCases } from "./list.js";
import type { CaseContext } from "./plan.js";
import { type AnyRecord, fieldOf, nameOf, OK } from "./shared.js";

/** A filter with every default filled in. */
export interface Filter {
  readonly param: string;
  readonly kind: FilterKind;
  readonly field: string;
  readonly values?: readonly (string | number | boolean)[];
  readonly min: string;
  readonly max: string;
  /** For `date-range`: the bounds are sent as a day. */
  readonly day?: boolean;
}

/** A range filter's bound for a value: its day, for a filter that takes days. */
export function boundOf(filter: Filter, value: unknown): unknown {
  return filter.day && typeof value === "string" ? value.slice(0, 10) : value;
}

/** What the list can do: stated on the resource, and read from its meta document. */
interface Features {
  readonly search: readonly string[];
  readonly filters: readonly Filter[];
  readonly ordering: readonly string[];
  readonly defaultOrdering: string | undefined;
}

export type Rows = readonly AnyRecord[];

export function statedFeatures(options: TableOptions): Features {
  return {
    search: [...(options.search ?? [])],
    filters: Object.entries(options.filters ?? {}).map(([key, spec]) =>
      filterOf(key, spec, options.params),
    ),
    ordering: [...(options.ordering ?? [])],
    defaultOrdering: options.defaultOrdering,
  };
}

/** The operator each kind of filter sends, when the parameters are built from a template. */
const OPERATORS: Readonly<Record<FilterKind | "min" | "max", string>> = {
  exact: "eq",
  choices: "eq",
  boolean: "eq",
  id: "eq",
  contains: "ilike",
  range: "eq",
  "date-range": "eq",
  min: "gte",
  max: "lte",
};

/**
 * A filter with its parameters. Keyed by parameter (`status`, `role_id`), or, with a
 * `params.filter` template, by field: `filter[{field}][{op}]` makes `filter[status][eq]`.
 */
function filterOf(
  key: string,
  spec: FilterKind | FilterOptions,
  params: ListParams | undefined,
): Filter {
  const options = typeof spec === "string" ? { kind: spec } : spec;
  const template = params?.filter;
  const field = options.field ?? key;
  const op = (kind: FilterKind | "min" | "max") => params?.operators?.[kind] ?? OPERATORS[kind];
  const fill = (operator: string) =>
    (template as string).replaceAll("{field}", key).replaceAll("{op}", operator);
  const param = template ? fill(op(options.kind)) : key;
  return {
    param,
    kind: options.kind,
    field,
    ...(options.values && { values: options.values }),
    ...(options.day && { day: true }),
    min: options.min ?? (template ? fill(op("min")) : `${param}__gte`),
    max: options.max ?? (template ? fill(op("max")) : `${param}__lte`),
  };
}

/**
 * Reads the list's meta document: `{ search, ordering, filters: { status: { type, choices } },
 * default_ordering }`, or the same inside `data`. What the resource states wins.
 */
export async function readMeta(
  context: CaseContext,
  resource: Resource,
  options: TableOptions,
  stated: Features,
): Promise<Features> {
  const source =
    typeof options.meta === "string" ? { endpoint: `GET ${options.meta}` } : options.meta;
  const [method, route] = (source?.endpoint ?? "GET /meta").split(" ") as [HttpMethod, string];
  const path = joinPath(resource.path, route === "/" ? "" : route);
  const response = await context.step(`read the list meta of ${nameOf(resource)}`, () =>
    context.http(resource.platform).request(method, path, { expect: OK }),
  );
  const raw = response.raw as AnyRecord | null;
  const doc = (
    source && "read" in source && source.read
      ? fromListMeta(source.read(raw))
      : raw && typeof raw.data === "object" && raw.data !== null && !Array.isArray(raw.data)
        ? raw.data
        : (raw ?? {})
  ) as AnyRecord;
  const strings = (value: unknown) =>
    Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
  // `categoryId` stated and `category_id` in the meta are one filter.
  const filters = new Map(stated.filters.map((filter) => [sameName(filter.param), filter]));
  const metaFilters =
    typeof doc.filters === "object" && doc.filters !== null ? (doc.filters as AnyRecord) : {};
  for (const [param, spec] of Object.entries(metaFilters)) {
    if (filters.has(sameName(param))) continue;
    const described = (typeof spec === "object" && spec !== null ? spec : {}) as AnyRecord;
    const choices = strings(described.choices);
    const kind: FilterKind =
      choices.length > 0 ? "choices" : described.type === "boolean" ? "boolean" : "exact";
    filters.set(
      sameName(param),
      filterOf(param, { kind, ...(choices.length > 0 && { values: choices }) }, options.params),
    );
  }
  const union = (a: readonly string[], b: readonly string[]) => {
    const names = new Set(a.map(sameName));
    return [...a, ...b.filter((name) => !names.has(sameName(name)))];
  };
  const defaultOrdering = doc.default_ordering ?? doc.defaultOrdering;
  return {
    search: union(stated.search, strings(doc.search)),
    filters: [...filters.values()],
    ordering: union(stated.ordering, strings(doc.ordering)),
    defaultOrdering:
      stated.defaultOrdering ?? (typeof defaultOrdering === "string" ? defaultOrdering : undefined),
  };
}

/** What a `MetaSource`'s `read` returns, in the shape of the built-in meta document. */
function fromListMeta(meta: ListMeta): AnyRecord {
  return {
    search: meta.search ?? [],
    ordering: meta.ordering ?? [],
    filters: meta.filters ?? {},
    ...(meta.defaultOrdering !== undefined && { default_ordering: meta.defaultOrdering }),
  };
}

/** The query that brings the record onto page 1: the suite's, or a search for it. */
export function baseQuery<TDef extends ResourceDefinition>(
  record: ItemOf<TDef>,
  settings: ListCases<TDef>,
  features: Features,
  searchParam: string,
): AnyRecord | undefined {
  if (settings.query) return { ...settings.query(record) };
  const field = features.search[0];
  if (field === undefined) return undefined;
  const value = fieldOf(record, field);
  return typeof value === "string" || typeof value === "number"
    ? { [searchParam]: String(value) }
    : undefined;
}

/** The record's value a filter is checked with. */
export function recordValue(
  record: AnyRecord,
  filter: Filter,
  name: string,
): string | number | boolean {
  const value = plain(fieldOf(record, filter.field));
  if (typeof value !== "string" && typeof value !== "number" && typeof value !== "boolean") {
    throw new TypeError(
      `The ${name} record has no \`${filter.field}\` for the "${filter.param}" filter; set \`field\` on the filter to the record's field.`,
    );
  }
  return value;
}

export function rowValue(row: AnyRecord, filter: Filter): unknown {
  return plain(fieldOf(row, filter.field));
}

/** An expanded relation (`{ id, name }`) stands for its id. */
function plain(value: unknown): unknown {
  if (typeof value === "object" && value !== null && "id" in value) {
    return (value as AnyRecord).id;
  }
  return value;
}

/** Equal as the API would see it: `"5"` is `5`, `"Draft"` is `"draft"`. */
export function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === undefined || a === null || b === undefined || b === null) return false;
  return String(a).toLowerCase() === String(b).toLowerCase();
}

export function contains(value: unknown, part: string): boolean {
  return (
    (typeof value === "string" || typeof value === "number") &&
    String(value).toLowerCase().includes(part.toLowerCase())
  );
}

export function between(value: unknown, min: unknown, max: unknown, kind: FilterKind): boolean {
  const toNumber = (v: unknown) =>
    kind === "date-range" ? Date.parse(String(v).slice(0, 10)) : Number(v);
  const x = toNumber(value);
  if (Number.isNaN(x)) return false;
  return (min === undefined || x >= toNumber(min)) && (max === undefined || x <= toNumber(max));
}

/** The first row out of order (its index), or -1. Rows without the field are skipped. */
export function outOfOrder(rows: Rows, order: string): number {
  const descending = order.startsWith("-");
  const field = order.replace(/^-/, "");
  let previous: { value: unknown } | undefined;
  for (const [index, row] of rows.entries()) {
    const value = plain(fieldOf(row, field));
    if (value === undefined || value === null) continue;
    if (previous) {
      const ascending = inOrder(previous.value, value);
      if (descending ? !inOrder(value, previous.value) : !ascending) return index;
    }
    previous = { value };
  }
  return -1;
}

/**
 * `a` may come before `b`: by number when both are numbers, else by text, either by code point or
 * ignoring case (databases collate both ways).
 */
function inOrder(a: unknown, b: unknown): boolean {
  const x = Number(a);
  const y = Number(b);
  if (a !== "" && b !== "" && typeof a !== "boolean" && !Number.isNaN(x) && !Number.isNaN(y)) {
    return x <= y;
  }
  const s = String(a);
  const t = String(b);
  return s <= t || s.localeCompare(t, undefined, { sensitivity: "base" }) <= 0;
}

/** The enum a row schema gives a field, for a `choices` filter. */
export function enumOf(
  resource: Resource,
  operation: "list" | "table",
  field: string,
): readonly (string | number)[] | undefined {
  const schema = resource.operations[operation]?.response;
  const json = schema ? jsonSchemaOf(schema) : undefined;
  const properties = (json?.properties ?? {}) as Record<string, AnyRecord>;
  const property = fieldOf(properties, field) as AnyRecord | undefined;
  const values = property?.enum;
  return Array.isArray(values) ? (values as (string | number)[]) : undefined;
}

/** `status = draft, search = Lamp`. */
export function conditions(query: AnyRecord): string {
  return Object.entries(query)
    .map(([key, value]) => `${key} = ${String(value)}`)
    .join(", ");
}

/** ` where status = draft, search = Lamp`, or `""`. */
export function describeQuery(query: AnyRecord | undefined): string {
  return query && Object.keys(query).length > 0 ? ` where ${conditions(query)}` : "";
}

/** `createdAt`, `created_at` and `CreatedAt` name one field. */
function sameName(name: string): string {
  return name.replace(/[_-]/g, "").toLowerCase();
}

/**
 * The query with its ordering value in the wire format. Names are written as the record's
 * fields (`-createdAt`); a platform with `requestKeys: "snake"` gets `-created_at`. The
 * client re-keys parameter names the same way.
 */
export function orderingOnWire(
  context: CaseContext,
  resource: Resource,
  query: AnyRecord,
  param: { readonly ordering: string } & Pick<ListParams, "direction" | "directions">,
): AnyRecord {
  const value = query[param.ordering];
  if (typeof value !== "string") return query;
  const snake = context.http(resource.platform).platform.requestKeys === "snake";
  const named = (field: string) => (snake ? toSnakeCase(field) : field);
  if (param.direction) {
    // `sortBy=name&order=desc`: the first field, its direction in a parameter of its own.
    const [first = ""] = value.split(",");
    const descending = first.startsWith("-");
    const [ascending, down] = param.directions ?? ["asc", "desc"];
    return {
      ...query,
      [param.ordering]: named(first.replace(/^-/, "")),
      [param.direction]: descending ? down : ascending,
    };
  }
  if (!snake) return query;
  const wire = value
    .split(",")
    .map((field) =>
      field.replace(/^(-?)(.*)$/, (_, sign: string, name: string) => sign + named(name)),
    )
    .join(",");
  return { ...query, [param.ordering]: wire };
}
