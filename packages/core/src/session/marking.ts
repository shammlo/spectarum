import { createFieldsOf, jsonSchemaOf } from "../data/schema.js";
import type { Operation, Resource } from "../resources/resource.js";
import type { StandardSchemaV1 } from "../resources/standard-schema.js";
import { isSpectarumValue } from "../run/run-context.js";

/** The body an operation sends; a resource without create is made by changing a record. */
export function bodyOf(
  resource: Resource,
  operation: Operation | "action",
): StandardSchemaV1 | undefined {
  const { create, update, patch } = resource.operations;
  if (operation === "create") return create?.body ?? update?.body ?? patch?.body;
  return operation === "action" ? undefined : resource.operations[operation]?.body;
}

/** Whether a schema can be read as JSON Schema; `z.date()` and the like cannot. */
export function readable(schema: StandardSchemaV1): boolean {
  try {
    return jsonSchemaOf(schema) !== undefined;
  } catch {
    return false;
  }
}

/** `/orders/:orderId/items` → `items`. */
export function nameFromPath(path: string): string {
  return (
    path
      .split("/")
      .filter((part) => part && !part.startsWith(":"))
      .at(-1) ?? path
  );
}

export const MARKED = new WeakMap<Resource, boolean>();

export function isMarked(resource: Resource, name: string): boolean {
  if (!resource.operations.create || typeof resource.dependsOn === "function") return true;
  let n = 0;
  // A stand-in `unique()` for a run named "probe", so even a compact shape is recognised.
  const sample =
    resource.sample?.({ unique: (label) => `sp-probe-w0-${n++}-${label ?? ""}` }) ?? {};
  if (createdByTests(sample, "probe")) return true;
  let fields: ReturnType<typeof createFieldsOf>;
  try {
    fields = createFieldsOf(resource, name);
  } catch {
    // No body to read: only the sample makes the payload, and it has no unique() value.
    return resource.sample === undefined;
  }
  // A string field marked `.meta({ unique })` is generated with `unique()`, unless the sample sets it.
  return fields.some(
    (field) =>
      field.hints.unique !== undefined &&
      field.schema.type === "string" &&
      !Object.hasOwn(sample, field.name),
  );
}

/**
 * True when a top-level string field was made by `unique()`: a record some test owns. Any run's
 * value counts, in whatever shape it was given to fit its field, compact included, so a record
 * another shard is making is never taken for one the API had. This run's values also count with
 * their separators simply removed (`sp<run>w01`), which only the run id tells apart.
 */
export function createdByTests(item: Record<string, unknown>, runId?: string): boolean {
  return Object.values(item).some(
    (value) =>
      typeof value === "string" &&
      (isSpectarumValue(value) || (runId !== undefined && isSpectarumValue(value, runId))),
  );
}
