import type { Response } from "@playwright/test";
import type { Action, BuiltDependency, CaseContext, HttpResponse, Resource } from "@spectarum/core";
import { actionTarget, joinPath, shapeBody, validBody } from "@spectarum/core/internal";
import type { FieldValue, FormSpec, ResponseSpec } from "@spectarum/ui";
import type { FormDriver } from "./driver.js";
import type { FormCaseContext } from "./suite-shared.js";

/** Names in a path: `/products/:id/edit` → `["id"]`. */
function paramsOf(path: string): string[] {
  return [...path.matchAll(/:([A-Za-z_][A-Za-z0-9_]*)/g)].map((match) => match[1] as string);
}

/** An edit form: its url names the record (`:id`), or it opens from the record's row. */
function edits(spec: FormSpec): boolean {
  return (spec.url !== undefined && paramsOf(spec.url).length > 0) || spec.open?.row !== undefined;
}

/**
 * For a spec bound to a resource: the record to edit (created through the API), the request the
 * form sends, and values for its fields from a payload built through the API.
 */
export async function prepare(
  spec: FormSpec,
  resource: Resource,
  context: FormCaseContext,
): Promise<{
  params?: Record<string, string | number>;
  record?: Record<string, unknown>;
  response: ResponseSpec;
  values: Record<string, FieldValue>;
}> {
  const collection = `${context.http(resource.platform).platform.prefix}${resource.path}`;
  const create = resource.operations.create;
  let params: Record<string, string | number> | undefined;
  let edited: Record<string, unknown> | undefined;
  // The request the form sends is the resource's create (or update) as the resource states it.
  let response: ResponseSpec = {
    method: create?.method ?? "POST",
    path: joinPath(collection, create?.path ?? ""),
  };
  if (edits(spec)) {
    const record = (await context.step("create the record to edit", () =>
      context.create(resource),
    )) as Record<string, unknown>;
    const id = record[resource.idField ?? "id"];
    edited = record;
    params = {};
    for (const name of paramsOf(spec.url as string)) {
      const value = name === "id" ? id : record[name];
      if (typeof value !== "string" && typeof value !== "number") {
        throw new TypeError(
          `formSuite(${spec.name}): its url needs :${name}, and the record made to edit has none.`,
        );
      }
      params[name] = value;
    }
    const writes = [resource.operations.update, resource.operations.patch].filter(
      (operation) => operation !== undefined,
    );
    const member = (writes[0]?.path ?? "/:id").replace(":id", encodeURIComponent(String(id)));
    response = {
      method: writes.length > 0 ? [...new Set(writes.map((w) => w.method))] : ["PUT", "PATCH"],
      path: joinPath(collection, member),
    };
  }
  const built = await context.step("build the values through the API", () =>
    context.build(resource),
  );
  const values = await valuesFrom(
    spec,
    built.body as Record<string, unknown>,
    built.dependencies,
    context,
  );
  return { ...(params && { params }), ...(edited && { record: edited }), response, values };
}

/**
 * For a spec bound to an action: the record it works on (made through the API, as the action's
 * own tests make it), the request the form sends, and values from the action's valid body.
 */
export async function prepareAction(
  spec: FormSpec,
  action: Action,
  context: FormCaseContext,
): Promise<{
  params: Record<string, string | number>;
  record: Record<string, unknown>;
  response: ResponseSpec;
  values: Record<string, FieldValue>;
}> {
  const resource = action.resource;
  const target = await context.step(`create the record ${action.name} works on`, () =>
    actionTarget(context, action),
  );
  const record = target.record as Record<string, unknown>;
  const param = (name: string): string | number => {
    const value = name === "id" ? target.id : (target.params[name] ?? record[name]);
    if (typeof value !== "string" && typeof value !== "number") {
      throw new TypeError(
        `formSuite(${spec.name}): its url needs :${name}, and the record ${action.name} works on has none.`,
      );
    }
    return value;
  };
  const params: Record<string, string | number> = {};
  for (const name of paramsOf(spec.url ?? "")) params[name] = param(name);
  const collection = `${context.http(resource.platform).platform.prefix}${resource.path}`;
  const path = action.path.replace(/:([A-Za-z_][A-Za-z0-9_]*)/g, (_, name: string) =>
    encodeURIComponent(String(param(name))),
  );
  const body = await context.step("build the action's body", () =>
    validBody(context, action, target),
  );
  const values = await valuesFrom(spec, (body ?? {}) as Record<string, unknown>, {}, context);
  return {
    params,
    record,
    response: { method: action.method, path: joinPath(collection, path) },
    values,
  };
}

/** Each field's value from the built payload; a dependency's option by its `optionLabel`. */
async function valuesFrom(
  spec: FormSpec,
  body: Record<string, unknown>,
  dependencies: Readonly<Record<string, BuiltDependency>>,
  context: CaseContext,
): Promise<Record<string, FieldValue>> {
  const values: Record<string, FieldValue> = {};
  for (const [key, def] of Object.entries(spec.fields)) {
    // A field's own value is what the spec wants filled; the built payload only fills the rest.
    if (def.value !== undefined) continue;
    const property = def.property ?? key;
    const dependency = dependencies[property];
    const raw = valueAt(body, property);
    const record =
      dependency ?? (def.resource && isId(raw) ? { resource: def.resource, id: raw } : undefined);
    if (record) {
      if (!def.optionLabel) {
        values[key] = { value: String(record.id) };
        continue;
      }
      const read = await context.client(record.resource).retrieve(record.id, { expect: 200 });
      values[key] = optionOf(def.optionLabel(read.body as Readonly<Record<string, unknown>>));
      continue;
    }
    if (
      raw === null ||
      typeof raw === "string" ||
      typeof raw === "number" ||
      typeof raw === "boolean"
    ) {
      values[key] = raw;
    } else if (Array.isArray(raw) && raw.every((item) => isId(item))) {
      // A list of plain values, such as the options a multiselect ticks.
      values[key] = raw.map(String);
    }
  }
  return values;
}

/** The value at a property, or at a dotted path into nested objects and lists: `items.0.quantity`. */
function valueAt(body: Record<string, unknown>, path: string): unknown {
  if (path in body) return body[path];
  let at: unknown = body;
  for (const segment of path.split(".")) {
    if (at === null || typeof at !== "object") return undefined;
    at = (at as Record<string, unknown>)[segment];
  }
  return at;
}

/** What `optionLabel` returns, as an option: its label, or a pattern its text matches. */
export function optionOf(shown: unknown): FieldValue {
  return shown instanceof RegExp ? { match: shown } : String(shown);
}

function isId(value: unknown): value is string | number {
  return typeof value === "string" || typeof value === "number";
}

/**
 * Puts what the form created on the case's cleanup: every successful response to the create
 * request, also from a case that failed, or from a form that created a record and then showed an
 * error. An edit form's record was made through the API, so it is already there.
 */
export async function adoptCreated(spec: FormSpec, form: FormDriver, context: CaseContext) {
  const resource = spec.resource;
  if (!resource || edits(spec)) return;
  const client = context.client(resource);
  const seen = new Set<string>();
  for (const response of form.responses.filter((r) => r.ok())) {
    const created = await idOf(response, client);
    if (created === undefined) {
      throw new Error(
        `${spec.name}: the form created a record, but ${response.request().method()} ${new URL(response.url()).pathname} returned no id to delete it by. Set \`idField\` on the resource.`,
      );
    }
    if (seen.has(String(created.id))) continue;
    seen.add(String(created.id));
    client.adopt(created.id, created.body);
  }
}

async function idOf(
  response: Response,
  client: ReturnType<CaseContext["client"]>,
): Promise<{ id: string | number; body: unknown } | undefined> {
  let raw: unknown;
  try {
    raw = await response.json();
  } catch {
    raw = undefined;
  }
  const body = shapeBody(raw, response.status(), client.http.platform.response ?? {});
  const id = client.idOf({
    status: response.status(),
    ok: true,
    headers: response.headers(),
    body,
    raw,
  } as unknown as HttpResponse);
  return id === undefined ? undefined : { id, body };
}
