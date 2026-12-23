import { identifier, pascal, singular, words } from "../names.js";
import type { Document, Endpoint, Json, Method } from "./document.js";
import { type CodeOptions, type Field, fieldsOf, key, merge, quote, zodCode } from "./zod-code.js";

/** What the project's config says about the platform the resources are for. */
export interface Target {
  readonly platform: string;
  /** `/api/v1`: left out of the resources' paths, as the config adds it. */
  readonly prefix: string;
  /** Where a record is in a response, from the config's `response.unwrap`. */
  readonly unwrap: string | undefined;
  /** The API's name of a field as the tests read it: `created_at` as `createdAt`, if re-keyed. */
  readonly responseKey: (name: string) => string;
  /** The same for a field that is sent. */
  readonly bodyKey: (name: string) => string;
  readonly extension: ".ts" | ".js";
  /** The resources the project has, by name, with the file to import each from: `categories`. */
  readonly existing: ReadonlyMap<string, { readonly path: string; readonly file: string }>;
}

export interface PlannedResource {
  readonly name: string;
  /** `order-items`: its files' name. */
  readonly file: string;
  readonly path: string;
  readonly operations: readonly string[];
  readonly actions: readonly string[];
  readonly resourceCode: string;
  readonly actionsCode?: string;
  readonly suiteCode: string;
  /** What only a person can say, for this resource. */
  readonly notes: readonly string[];
  /** The project has it: written again, to bring its files up to date. */
  readonly known: boolean;
}

export interface ImportPlan {
  readonly resources: readonly PlannedResource[];
  /** Resources of the document the project already describes, by path. */
  readonly known: readonly string[];
  /** Requests no resource took, and why. */
  readonly left: readonly { readonly request: string; readonly reason: string }[];
  /** The server's own path, which the config does not say: the resources' paths come after it. */
  readonly prefix?: string;
  /** The document's records are inside this key, and the config does not say so. */
  readonly unwrap?: string;
}

const LIST_KEYS = ["data", "items", "results", "records", "rows", "content"];
const ANSWER = { create: "Created", update: "Updated", patch: "Patched" } as const;
const NAME_FIELDS = ["name", "title", "label", "subject", "slug", "code", "username"];

/** A collection and what it can do, before it is named and written. */
interface Group {
  /** `/orders/{orderId}/items`, without its last slash. */
  readonly path: string;
  readonly slash: boolean;
  /** The member's parameter: `itemId` of `/items/{itemId}`. */
  readonly param: string | undefined;
  readonly at: Partial<
    Record<"table" | "list" | "create" | "retrieve" | "update" | "patch" | "delete", Endpoint>
  >;
  readonly listPath?: string;
  readonly actions: readonly { readonly endpoint: Endpoint; readonly segment: string }[];
}

/** Turns a document's requests into resources with their operations, actions and suites. */
export function planImport(
  document: Document,
  target: Target,
  only: readonly string[] = [],
  /** Write the resources the project has again too, under the names they have. */
  update = false,
): ImportPlan {
  const left: { request: string; reason: string }[] = [];
  const live: Endpoint[] = [];
  for (const endpoint of document.endpoints) {
    if (endpoint.deprecated) left.push({ request: requestOf(endpoint), reason: "deprecated" });
    else live.push({ ...endpoint, path: afterPrefix(endpoint.path, document.base, target.prefix) });
  }
  const { groups, rest } = group(live, document);
  for (const endpoint of rest) {
    left.push({ request: requestOf(endpoint), reason: reasonFor(endpoint) });
  }

  const known: string[] = [];
  const names = new Map<Group, string>();
  const taken = new Set(target.existing.keys());
  const existingPaths = new Map(
    [...target.existing].map(([name, { path }]) => [shapeOf(path), name]),
  );
  /** The resources a field or a path may point at, by the shape of their path. */
  const byPath = new Map<string, { name: string; group?: Group }>(
    [...existingPaths].map(([path, name]) => [path, { name }]),
  );
  // The shortest path gets the plain name: `/users` is `users`, `/admin/users` is `adminUsers`.
  const sorted = [...groups].sort((a, b) => depth(a.path) - depth(b.path));
  const asked = (name: string, path: string) =>
    only.length === 0 ||
    only.some((wanted) => wanted === name || shapeOf(wanted) === shapeOf(path));
  for (const each of sorted) {
    const own = existingPaths.get(shapeOf(each.path));
    if (own !== undefined) {
      if (!update) known.push(each.path);
      else {
        names.set(each, own);
        byPath.set(shapeOf(each.path), { name: own, group: each });
      }
      continue;
    }
    const name = nameFor(each.path, taken);
    if (!asked(name, each.path)) continue;
    taken.add(name);
    names.set(each, name);
    byPath.set(shapeOf(each.path), { name, group: each });
  }

  const unwrap = target.unwrap ?? commonWrapper([...names.keys()], document);
  const needs = new Map<string, Set<string>>();
  /** Whether `from` may need `to` without `to` needing `from`: files that import each other. */
  const reaches = (from: string, to: string): boolean =>
    from === to || [...(needs.get(from) ?? [])].some((next) => reaches(next, to));

  // Each is written, asked for or not: which one needs which depends on the others.
  const written = [...names].map(([each, name]) =>
    write(each, name, {
      document,
      target,
      unwrap,
      byPath,
      depend(to) {
        if (reaches(to, name)) return false;
        needs.set(name, (needs.get(name) ?? new Set()).add(to));
        return true;
      },
    }),
  );
  return {
    resources: written.filter(({ name, path }) => asked(name, path)),
    known,
    left,
    ...(target.prefix === "" && document.base !== "" && { prefix: document.base }),
    ...(target.unwrap === undefined && unwrap !== undefined && { unwrap }),
  };
}

const requestOf = ({ method, path }: Endpoint) => `${method} ${path}`;
/** `orderItems` → `order-items`. */
const fileOf = (name: string) => words(name).join("-").toLowerCase();
const depth = (path: string) => path.split("/").length;
/** A path whatever its parameters are called: `/orders/{id}/items`, `/orders/:orderId/items`. */
export const shapeOf = (path: string) =>
  path.replace(/\{[^}]*\}|:[A-Za-z_]\w*/g, "{}").replace(/\/+$/, "") || "/";

/** The prefix may be in the server's address, in each path, or in part of both. */
export function afterPrefix(path: string, base: string, prefix: string): string {
  if (!prefix) return path;
  const found = [`${base}${path}`, path].find((each) => each.startsWith(`${prefix}/`));
  return found === undefined ? path : found.slice(prefix.length);
}

/** `/orders/{orderId}` → `["/orders", "orderId"]`. */
function memberOf(path: string): [collection: string, param: string] | undefined {
  const match = /^(.+)\/\{([^}/]+)\}\/?$/.exec(path);
  return match ? [match[1] as string, match[2] as string] : undefined;
}

function group(
  endpoints: readonly Endpoint[],
  document: Document,
): { groups: Group[]; rest: Endpoint[] } {
  const at = new Map<string, Partial<Record<Method, Endpoint>>>();
  for (const endpoint of endpoints) {
    const path = endpoint.path.replace(/\/+$/, "");
    at.set(path, { ...at.get(path), [endpoint.method]: endpoint });
  }
  const members = new Map<string, { param: string; path: string }>();
  for (const path of at.keys()) {
    const member = memberOf(path);
    if (member) members.set(member[0], { param: member[1], path });
  }
  /** Not a page of the user's own account, which is one record at a collection's address. */
  const lists = (endpoint: Endpoint | undefined) => endpoint && isList(endpoint.response, document);
  const isCollection = (path: string) => {
    if (path === "" || /\}$/.test(path) || (path.match(/\{/g) ?? []).length > 1) return false;
    const own = at.get(path);
    const member = members.get(path);
    const one = member && at.get(member.path);
    // A record that can be read or changed, or a collection that can be listed and added to.
    return Boolean(
      (one && (one.GET || one.PUT || one.PATCH || one.DELETE) && (own || one.GET)) ||
        (lists(own?.GET) && own?.POST),
    );
  };
  const used = new Set<Endpoint>();
  const use = (endpoint: Endpoint | undefined) => {
    if (endpoint) used.add(endpoint);
    return endpoint;
  };
  const collections = [...new Set([...at.keys(), ...members.keys()])].filter(isCollection);
  const groups = collections.map((path): Group => {
    const own = at.get(path) ?? {};
    const member = members.get(path);
    const one = (member && at.get(member.path)) ?? {};
    // Beside the table, some APIs have a lighter list, for a dropdown.
    const table = lists(own.GET) ? own.GET : undefined;
    const listPath = table
      ? ["/list", "/all"].find(
          (end) => at.get(`${path}${end}`)?.GET && !isCollection(`${path}${end}`),
        )
      : undefined;
    const slots = {
      table: use(table),
      list: listPath === undefined ? undefined : use(at.get(`${path}${listPath}`)?.GET),
      create: use(own.POST),
      retrieve: use(one.GET),
      update: use(one.PUT),
      patch: use(one.PATCH),
      delete: use(one.DELETE),
    };
    const actions = [...at]
      .filter(([other]) => member && other.startsWith(`${member.path}/`) && !isCollection(other))
      .flatMap(([other, methods]) => {
        const segment = other.slice((member as { path: string }).path.length + 1);
        if (!/^[\w-]+$/.test(segment)) return [];
        // Reading is no action: `GET /orders/7/history` changes nothing to test.
        return (["POST", "PUT", "PATCH", "DELETE"] as const).flatMap((method) => {
          const endpoint = use(methods[method]);
          return endpoint ? [{ endpoint, segment }] : [];
        });
      });
    const any = Object.values(slots).find((endpoint) => endpoint !== undefined);
    return {
      path,
      slash: any?.path.endsWith("/") === true,
      param: member?.param,
      at: Object.fromEntries(
        Object.entries(slots).filter(([, endpoint]) => endpoint),
      ) as Group["at"],
      ...(listPath !== undefined && { listPath }),
      actions,
    };
  });
  return { groups, rest: endpoints.filter((endpoint) => !used.has(endpoint)) };
}

function reasonFor({ method, path }: Endpoint): string {
  if ((path.match(/\{/g) ?? []).length > 2) return "nested more than one level";
  if (method === "GET") return "only reads; write a test with api.platform(…).get(…)";
  return "not an operation on a record; write a test, or a defineAction by hand";
}

/** `/orders/{id}/items` → `orderItems`; a taken name takes the segment before it too. */
function nameFor(path: string, taken: ReadonlySet<string>): string {
  const parts = path.split("/").filter((part) => part !== "");
  const last = parts.at(-1) as string;
  const before: string[] = [];
  parts.slice(0, -1).forEach((part, index) => {
    if (part.startsWith("{")) return;
    before.push(parts[index + 1]?.startsWith("{") ? singular(part) : part);
  });
  const nested = parts.at(-2)?.startsWith("{") === true;
  for (let extra = nested ? 1 : 0; extra <= before.length; extra++) {
    const name = identifier([...before.slice(before.length - extra), last].join("-"));
    if (!taken.has(name)) return name;
  }
  for (let n = 2; ; n++) {
    const name = `${identifier(last)}${n}`;
    if (!taken.has(name)) return name;
  }
}

/** The key most single records are inside, when the config does not say: `{ data: { … } }`. */
function commonWrapper(groups: readonly Group[], document: Document): string | undefined {
  const records = groups.flatMap(({ at }) => at.retrieve?.response ?? at.create?.response ?? []);
  const found = records.map((response) => {
    const { properties } = merge(response, document) as { properties?: Json };
    if (!properties || "id" in properties) return undefined;
    return ["data", "result", "item"].find(
      (name) => name in properties && merge(properties[name], document).properties !== undefined,
    );
  });
  const wrapped = found.filter((name) => name !== undefined);
  return wrapped.length > records.length / 2 ? wrapped[0] : undefined;
}

interface Writing {
  readonly document: Document;
  readonly target: Target;
  readonly unwrap: string | undefined;
  readonly byPath: ReadonlyMap<string, { name: string; group?: Group }>;
  /** Notes that this resource needs another, unless that one needs it already. */
  depend(to: string): boolean;
}

function write(group: Group, name: string, writing: Writing): PlannedResource {
  const { document, target, unwrap, byPath } = writing;
  const { at } = group;
  const response: CodeOptions = {
    document,
    side: "response",
    rename: target.responseKey,
  };
  const sent: CodeOptions = { document, side: "body", rename: target.bodyKey };
  const notes: string[] = [];
  const schemas = new Schemas(pascal(singular(name)));
  const known = target.existing.get(name);
  const file = known?.file ?? fileOf(name);

  /** A response's schema without its wrapper. */
  const unwrapped = (schema: Json | undefined): Json | undefined => {
    if (!schema) return undefined;
    let current = merge(schema, document);
    for (const part of unwrap?.split(".") ?? []) {
      const { properties } = current as { properties?: Json };
      if (!properties || !(part in properties)) return current;
      current = merge(properties[part], document);
    }
    return current;
  };

  // The record: what reading one answers, else what making or changing one does.
  const recordSchema = [at.retrieve, at.create, at.update, at.patch]
    .map((endpoint) => unwrapped(endpoint?.response))
    .find((schema) => schema && fieldsOf(schema, response));
  const record = recordSchema && fieldsOf(recordSchema, response);
  const recordName = recordSchema && schemas.add("", zodCode(recordSchema, response));
  const id = record && idFieldOf(record, group);

  const operations: string[] = [];
  const lines: string[] = [];
  const say = (operation: string, options: readonly string[]) => {
    operations.push(operation);
    lines.push(options.length === 0 ? `${operation}: true` : `${operation}: ${object(options)}`);
  };
  const imports = new Map<string, string>();

  for (const operation of ["table", "list"] as const) {
    const endpoint = at[operation];
    if (!endpoint) continue;
    const { row, items } = rowsOf(unwrapped(endpoint.response), response);
    const options: string[] = [];
    // `/all` is not where a list is looked for.
    if (operation === "list" && group.listPath !== "/list") {
      options.push(`endpoint: ${quote(`GET ${group.listPath}${group.slash ? "/" : ""}`)}`);
    }
    if (row) {
      const code = zodCode(row, response);
      const rowName = schemas.add(operation === "table" ? "Row" : "Option", code);
      if (rowName !== recordName) options.push(`response: ${rowName}`);
    }
    if (items !== undefined) options.push(`items: ${quote(items)}`);
    if (operation === "table" || !at.table) {
      options.push(...pagingOf(endpoint), ...filtersOf(endpoint, row, response));
    }
    say(operation, options);
  }
  if (at.retrieve) {
    const reads = unwrapped(at.retrieve.response);
    say(
      "retrieve",
      recordName && reads && reads === recordSchema ? [`response: ${recordName}`] : [],
    );
  }

  /** One record's body, where the API takes one or a list of them. */
  const oneOf = (schema: Json): Json => {
    const merged = merge(schema, document);
    const choices = [merged.oneOf, merged.anyOf].find(Array.isArray) ?? [];
    const single = choices.filter((choice) => merge(choice, document).type !== "array");
    return single.length === 1 && single.length < choices.length ? (single[0] as Json) : schema;
  };
  const sends = (endpoint: Endpoint | undefined) => {
    const schema = endpoint?.body && oneOf(endpoint.body.schema);
    return schema && fieldsOf(schema, sent) ? schema : undefined;
  };
  const bodyOf = (endpoint: Endpoint | undefined) => {
    const schema = sends(endpoint);
    return schema && zodCode(schema, sent);
  };
  const bodies = { create: bodyOf(at.create), update: bodyOf(at.update), patch: bodyOf(at.patch) };
  const loosely = (code: string | undefined) => code?.replaceAll(".optional()", "");
  for (const operation of ["create", "update", "patch"] as const) {
    const endpoint = at[operation];
    if (!endpoint) continue;
    const options: string[] = [];
    const body = bodies[operation];
    const inherited =
      operation === "create"
        ? undefined
        : operation === "update"
          ? bodies.create
          : (bodies.update ?? bodies.create);
    // Left out, a change sends what create accepts; a patch, any part of it.
    const alike = operation === "patch" ? loosely(body) === loosely(inherited) : body === inherited;
    if (body !== undefined && !alike) {
      options.push(`body: ${schemas.add(pascal(operation), body)}`);
    }
    const answer = unwrapped(endpoint.response);
    const code = answer && fieldsOf(answer, response) ? zodCode(answer, response) : undefined;
    if (code !== undefined && schemas.get("") !== code) {
      options.push(`response: ${schemas.add(ANSWER[operation], code)}`);
    }
    if (endpoint.body && !body) {
      notes.push(
        endpoint.body.kind === "other"
          ? `${operation} sends neither JSON nor multipart (a form, or text), which Spectarum does not`
          : `${operation} sends something other than an object: write its \`body\` by hand`,
      );
    }
    say(operation, options);
  }
  if (at.delete) say("delete", []);

  const dependsOn: string[] = [];
  /** `categories`, or `categories.existing()` where the API has no way to make one. */
  const source = (to: { name: string; group?: Group }): string | undefined => {
    if (!to.group || to.group.at.create) return to.name;
    return to.group.at.table || to.group.at.list ? `${to.name}.existing()` : undefined;
  };
  const needsOther = (field: string, path: string | undefined, why: string) => {
    const other = path === undefined ? undefined : byPath.get(path);
    const from = other && source(other);
    if (!other || from === undefined || !writing.depend(other.name)) {
      notes.push(`${why}: say where it comes from in \`dependsOn: { ${key(field)}: … }\``);
      return;
    }
    dependsOn.push(from === field ? field : `${key(field)}: ${from}`);
    imports.set(other.name, target.existing.get(other.name)?.file ?? fileOf(other.name));
  };

  // A nested collection lives under a record of its parent's.
  let path = group.path;
  const parent = /^(.*)\/\{([^}]+)\}\//.exec(`${group.path}/`);
  if (parent) {
    const [, above = "", raw = ""] = parent;
    const param =
      raw === "id" ? `${identifier(singular(above.split("/").at(-1) ?? ""))}Id` : identifier(raw);
    path = path.replace(`{${raw}}`, `:${param}`);
    needsOther(param, shapeOf(above), `its path needs ${param}`);
  }
  const createBody = sends(at.create);
  const written = createBody && fieldsOf(createBody, sent);
  for (const [field, { schema, required }] of written ?? []) {
    const base = /^(.+?)(?:_id|Id|ID)$/.exec(field)?.[1];
    // Django names the field after the record, without `_id`: `category: 7`, never `"Lamps"`.
    if (!holdsId(schema, document, base !== undefined)) continue;
    const named = identifier(base ?? field).toLowerCase();
    const to = [...byPath].find(([, { name: other }]) => singular(other).toLowerCase() === named);
    // An optional one no resource answers for may be anything: an id in another system.
    if (to || (base !== undefined && required)) needsOther(field, to?.[0], `create needs ${field}`);
  }

  for (const [field, { schema, required }] of written ?? []) {
    // `items: [{ product_id }]`: only a field of the body itself is filled by `dependsOn`.
    const inside = merge(schema.items ?? schema, document);
    for (const [inner, { required: needed }] of (required && fieldsOf(inside, sent)) || []) {
      const base = /^(.+?)(?:_id|Id|ID)$/.exec(inner)?.[1];
      if (base === undefined || !needed) continue;
      notes.push(
        `create needs a real ${inner} in ${field}: make one in \`dependsOn: async ({ create }) => ({ ${key(field)}: … })\``,
      );
    }
  }

  const sample = written && sampleOf(written, singular(name));
  const multipart = [at.create, at.update, at.patch].some(
    (endpoint) => endpoint?.body?.kind === "multipart",
  );
  const definition = [
    `platform: ${quote(target.platform)}`,
    `path: ${quote(`${path}${group.slash ? "/" : ""}`)}`,
    ...(id !== undefined && id !== "id" ? [`idField: ${quote(id)}`] : []),
    ...(multipart ? ["multipart: true"] : []),
    ...(dependsOn.length > 0 ? [`dependsOn: { ${dependsOn.join(", ")} }`] : []),
    ...lines,
    ...(sample ? [sample] : []),
  ];
  if (record && id === undefined) {
    notes.push("its records have no id the document names: set `idField`");
  }

  const actions = actionsOf(group, name);
  const actionsCode =
    actions.length === 0
      ? undefined
      : writeActions(actions, name, file, writing, {
          recordName,
          recordCode: schemas.get(""),
          sent,
          response,
          unwrapped,
        });
  const { extension } = target;
  const zod = schemas.code.includes("zod.") ? `import { zod } from "@spectarum/data/zod";\n` : "";
  const others = [...imports]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([other, from]) => `import { ${other} } from "./${from}${extension}";\n`)
    .join("");
  return {
    name,
    file,
    path: group.path,
    known: known !== undefined,
    operations,
    actions: actions.map((action) => action.name),
    notes,
    resourceCode: `import { defineResource } from "@spectarum/core";
${zod}${others}
${schemas.code}export const ${name} = defineResource(${object(definition)});
`,
    ...(actionsCode !== undefined && { actionsCode }),
    suiteCode: `import { crudSuite } from "@spectarum/core";
${
  actions.length > 0
    ? `import { ${actions
        .map((action) => action.name)
        .sort()
        .join(", ")} } from "../resources/${file}.actions${extension}";\n`
    : ""
}import { ${name} } from "../resources/${file}${extension}";

export default crudSuite(${name}${actions.length > 0 ? `, { actions: [${actions.map((action) => action.name).join(", ")}] }` : ""});
`,
  };
}

/** A value that may be a record's id, alone or as one of the choices; plain text only if `text`. */
function holdsId(schema: Json, document: Document, text: boolean): boolean {
  if (schema.enum !== undefined) return false;
  const types = Array.isArray(schema.type) ? schema.type : [schema.type];
  if (types.includes("integer") || schema.format === "uuid") return true;
  if (text && types.includes("string")) return true;
  const choices = [schema.oneOf, schema.anyOf].find(Array.isArray) ?? [];
  return choices.some((choice) => merge(choice, document).type === "integer");
}

/** The schemas of one file, each written once under a name: `Order`, `OrderCreate`. */
class Schemas {
  readonly #base: string;
  readonly #byCode = new Map<string, string>();
  readonly #bySuffix = new Map<string, string>();

  constructor(base: string) {
    this.#base = base;
  }

  /** The name of the schema with this code: the one there is, else a new one. */
  add(suffix: string, code: string): string {
    const known = this.#byCode.get(code);
    if (known !== undefined) return known;
    const name = `${this.#base}${suffix}`;
    this.#byCode.set(code, name);
    this.#bySuffix.set(suffix, code);
    return name;
  }

  get(suffix: string): string | undefined {
    return this.#bySuffix.get(suffix);
  }

  get code(): string {
    return [...this.#byCode].map(([code, name]) => `export const ${name} = ${code};\n\n`).join("");
  }
}

/** The field that identifies a record: `id`, else the path's own name for it, else a usual one. */
function idFieldOf(record: ReadonlyMap<string, Field>, { path, param }: Group): string | undefined {
  const base = identifier(singular(path.split("/").at(-1) ?? ""));
  const plain = (text: string) => text.replace(/[_-]/g, "").toLowerCase();
  const wanted = ["id", param ?? "id", `${base}Id`, "uuid", "_id", "slug", "code"].map(plain);
  for (const name of wanted) {
    const field = [...record.keys()].find((each) => plain(each) === name);
    if (field !== undefined) return field;
  }
  return undefined;
}

/** Whether a response is a list of records. One the document does not describe may be. */
function isList(response: Json | undefined, document: Document, depth = 0): boolean {
  if (response === undefined) return true;
  const schema = merge(response, document);
  if (schema.items !== undefined) {
    const row = merge(schema.items, document);
    return row.type === undefined || row.type === "object";
  }
  const { properties } = schema as { properties?: Json };
  if (!properties) return schema.type === undefined && !schema.oneOf && !schema.anyOf;
  const lists = Object.entries(properties).filter(
    ([, value]) => merge(value, document).items !== undefined,
  );
  if (LIST_KEYS.some((name) => lists.some(([each]) => each === name))) return true;
  // `{ orders: [...], total: 3 }`; a record that holds one list has an id beside it.
  if (lists.length === 1 && !("id" in properties)) return true;
  return depth === 0 && "data" in properties && isList(properties.data as Json, document, 1);
}

/** The rows of a list response, and where they are when the response is not the list itself. */
function rowsOf(schema: Json | undefined, options: CodeOptions): { row?: Json; items?: string } {
  if (!schema) return {};
  const { document, rename } = options;
  if (schema.type === "array" || schema.items !== undefined)
    return { row: merge(schema.items, document) };
  const { properties } = schema as { properties?: Json };
  if (!properties) return {};
  const lists = Object.keys(properties).filter(
    (name) => merge(properties[name], document).items !== undefined,
  );
  const name =
    LIST_KEYS.find((each) => lists.includes(each)) ?? (lists.length === 1 ? lists[0] : undefined);
  if (name === undefined) return {};
  return { row: merge(merge(properties[name], document).items, document), items: rename(name) };
}

const PAGE_SIZE = ["page_size", "pageSize", "per_page", "perPage", "size", "limit"];

function pagingOf({ query }: Endpoint): string[] {
  const has = (names: readonly string[]) =>
    names.find((name) => query.some((each) => each.name === name));
  const written = (style: string, params: Record<string, string | undefined>, defaults: Json) => {
    const other = Object.entries(params).filter(
      ([name, value]) => value && value !== defaults[name],
    );
    return [
      `pagination: ${style}`,
      ...(other.length > 0
        ? [`params: { ${other.map(([name, value]) => `${name}: ${quote(value)}`).join(", ")} }`]
        : []),
    ];
  };
  const page = has(["page", "page_number", "pageNumber"]);
  const pageSize = has(PAGE_SIZE);
  // Without a page size, the number of rows on a page cannot be asked for.
  if (page && pageSize)
    return written("true", { page, pageSize }, { page: "page", pageSize: "page_size" });
  const offset = has(["offset", "skip"]);
  const limit = has(["limit", ...PAGE_SIZE]);
  if (offset && limit)
    return written(`"offset"`, { offset, limit }, { offset: "offset", limit: "limit" });
  return [];
}

/** Filters a row can be checked against: a choice or a yes/no parameter with a field's name. */
function filtersOf({ query }: Endpoint, row: Json | undefined, options: CodeOptions): string[] {
  const fields = row && fieldsOf(row, options);
  const filters = query.flatMap(({ name, schema }) => {
    const known = options.rename(name);
    const field = fields?.get(known)?.schema;
    if (!field) return [];
    if (Array.isArray(schema.enum) && Array.isArray(field.enum))
      return [`${key(known)}: "choices"`];
    return schema.type === "boolean" && field.type === "boolean"
      ? [`${key(known)}: "boolean"`]
      : [];
  });
  return filters.length > 0 ? [`filters: { ${filters.join(", ")} }`] : [];
}

/**
 * Names with `unique()` in them: tests that run at once don't clash, and what a stopped run leaves
 * can be found. Not `unique` in the schema, which would claim the API refuses a duplicate.
 */
function sampleOf(fields: ReadonlyMap<string, Field>, label: string): string | undefined {
  const fits = ({ schema }: Field) =>
    schema.type === "string" &&
    schema.enum === undefined &&
    schema.pattern === undefined &&
    (typeof schema.maxLength !== "number" || schema.maxLength >= 40);
  const named = NAME_FIELDS.find((name) => {
    const field = fields.get(name);
    return field && field.schema.format === undefined && fits(field);
  });
  const entries = [
    ...(named ? [`${named}: unique(${quote(label)})`] : []),
    ...[...fields]
      .filter(([, field]) => field.required && field.schema.format === "email" && fits(field))
      .map(([name]) => `${key(name)}: \`\${unique(${quote(label)})}@example.test\``),
  ];
  return entries.length > 0 ? `sample: ({ unique }) => ({ ${entries.join(", ")} })` : undefined;
}

interface NamedAction {
  readonly name: string;
  readonly endpoint: Endpoint;
  readonly segment: string;
}

/** `cancel`; with two methods on one address, `setAvatar` and `deleteAvatar`. */
function actionsOf({ actions }: Group, resource: string): NamedAction[] {
  const taken = new Set([resource]);
  return actions.map(({ endpoint, segment }) => {
    const shared = actions.filter((each) => each.segment === segment).length > 1;
    const verb = { POST: "add", PUT: "set", PATCH: "change", DELETE: "delete", GET: "get" }[
      endpoint.method
    ];
    const plain = identifier(segment, "action");
    let name = shared || endpoint.method === "DELETE" ? `${verb}${pascal(segment)}` : plain;
    while (taken.has(name)) name = `${name}${pascal(singular(resource))}`;
    taken.add(name);
    return { name, endpoint, segment };
  });
}

function writeActions(
  actions: readonly NamedAction[],
  name: string,
  file: string,
  { target }: Writing,
  given: {
    readonly recordName: string | undefined;
    readonly recordCode: string | undefined;
    readonly sent: CodeOptions;
    readonly response: CodeOptions;
    unwrapped(schema: Json | undefined): Json | undefined;
  },
): string {
  let usesRecord = false;
  const written = actions.map(({ name: action, endpoint, segment }) => {
    const answer = given.unwrapped(endpoint.response);
    const code =
      answer && fieldsOf(answer, given.response) ? zodCode(answer, given.response) : undefined;
    const isRecord =
      answer &&
      given.recordCode !== undefined &&
      zodCode(answer, given.response) === given.recordCode;
    if (isRecord) usesRecord = true;
    const slash = endpoint.path.endsWith("/") ? "/" : "";
    const spec = [
      `endpoint: ${quote(`${endpoint.method} /:id/${segment}${slash}`)}`,
      ...(endpoint.body && fieldsOf(endpoint.body.schema, given.sent)
        ? [`body: ${zodCode(endpoint.body.schema, given.sent)}`]
        : []),
      ...(endpoint.body?.kind === "multipart" ? ["multipart: true"] : []),
      ...(isRecord
        ? [`response: ${given.recordName}`]
        : code !== undefined
          ? [`response: ${code}`]
          : []),
    ];
    return `export const ${action} = defineAction(${name}, ${quote(action)}, ${object(spec)});\n`;
  });
  const code = written.join("\n");
  const names = [...(usesRecord ? [given.recordName as string] : []), name];
  return `import { defineAction } from "@spectarum/core";
${code.includes("zod.") ? `import { zod } from "@spectarum/data/zod";\n` : ""}import { ${names.join(", ")} } from "./${file}${target.extension}";

// Only the requests each must refuse are tested yet. Say how to prove it worked in \`tests\`:
// https://spectarum.shamlo.dev/guides/actions
${code}`;
}

/** `{ a, b }` over lines, or on one when it is short. */
function object(entries: readonly string[]): string {
  const short = `{ ${entries.join(", ")} }`;
  if (short.length <= 70 && entries.length <= 3 && !short.includes("\n")) return short;
  return `{\n${entries.map((entry) => `  ${entry.replaceAll("\n", "\n  ")},\n`).join("")}}`;
}
