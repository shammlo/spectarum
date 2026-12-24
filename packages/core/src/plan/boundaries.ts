import { compare } from "../assert/compare.js";
import { passwordValue } from "../data/password.js";
import { bodyFieldsOf, type JsonSchema, jsonSchemaOf, type SchemaField } from "../data/schema.js";
import { bodyUnionOf } from "../data/union.js";
import type { RecordId } from "../resources/client.js";
import type { WriteOptions } from "../resources/options.js";
import type { Resource } from "../resources/resource.js";
import type { RunContext } from "../run/run-context.js";
import { bodyOf } from "../session/marking.js";
import type { BoundaryCases } from "./crud-options.js";
import { NothingToCheck } from "./defaults.js";
import { relatedOf, round, typeOf, UNBOUNDED, unionEntries, withNested } from "./negative.js";
import { applyCase, getPath, splitFields } from "./paths.js";
import { type CaseContext, type TestCase, testCase } from "./plan.js";
import {
  type AnyRecord,
  answered,
  CHANGED,
  CREATED,
  loose,
  nameOf,
  OK,
  resolveTarget,
  sameValue,
  withVersion,
} from "./shared.js";

type Write = "create" | "update" | "patch";

/** A field at one of its limits. */
interface Limit {
  /** `name of 100 characters`, `price of 0`. */
  readonly title: string;
  value(run: RunContext): unknown;
}

/**
 * "accepts name of 100 characters", "accepts price of 0": one valid request per limit of the body's
 * schema, with the field exactly at it. The other side of the invalid cases, which go one past.
 */
export function boundaryCases(
  resource: Resource,
  operations: readonly Write[],
  settings: BoundaryCases,
): TestCase[] {
  const name = nameOf(resource);
  const where = `crudSuite(${name}).boundaries`;
  const known = new Set<string>();
  const covers = (names: readonly string[], field: string) =>
    names.some((each) => field === each || field.startsWith(`${each}.`));
  const cases = operations.flatMap((operation) => {
    const own = (resource.operations[operation]?.options as WriteOptions | undefined)?.body;
    // A change that sends what create accepts has create's limits: tried there, unless asked for.
    if (operation !== "create" && !own && !settings.operations) return [];
    const schema = bodyOf(resource, operation);
    if (!schema) return [];
    // Filled with another record's id: no value of ours would do.
    const filled = new Set(relatedOf(resource, operation).references ?? []);
    return entriesOf(schema, `the ${operation} body of ${name}`).flatMap(({ field, branch }) => {
      known.add(field.name);
      if (filled.has(field.name)) return [];
      if (settings.fields && !covers(settings.fields, field.name)) return [];
      if (covers(settings.except ?? [], field.name)) return [];
      return limitsOf(field).map((limit) =>
        testCase(
          `${operation} accepts ${limit.title}${branch ? ` when ${branch.discriminator} is ${String(branch.value)}` : ""}`,
          (context) =>
            accept(context, resource, operation, field.name, limit, {
              ...(branch && { [branch.discriminator]: branch.value }),
            }),
        ),
      );
    });
  });
  for (const field of [...(settings.fields ?? []), ...(settings.except ?? [])]) {
    if (!known.has(field)) {
      throw new TypeError(`${where}: no body has a field "${field}" (${[...known].join(", ")}).`);
    }
  }
  if (cases.length === 0) {
    throw new NothingToCheck(
      `${where}: no field has a limit to try. A length or a range gives one: \`z.string().max(100)\`, \`z.number().min(0)\`.`,
    );
  }
  return cases;
}

/** The body's fields, nested ones by their path, and which branch of a union each is in. */
function entriesOf(schema: unknown, label: string) {
  const document = jsonSchemaOf(schema);
  const union = document && bodyUnionOf(document);
  return union
    ? unionEntries(union, label).filter((entry) => entry.own === undefined)
    : withNested(bodyFieldsOf(schema, label), document as JsonSchema, label).map((field) => ({
        field,
        branch: undefined,
      }));
}

/** The limits of one field that a value can be made for. */
function limitsOf(field: SchemaField): Limit[] {
  const { name, schema, hints } = field;
  // Its value is not free: always the same, a file, or shaped as a phone number.
  if ("static" in hints && hints.static !== undefined) return [];
  if (hints.file !== undefined || hints.phone !== undefined) return [];
  if (Array.isArray(schema.enum) || schema.const !== undefined) return [];
  const type = typeOf(schema);
  if (type === "number" || type === "integer") return numberLimits(name, schema, type);
  if (type !== "string") return [];
  const rules = hints.password;
  const min = rules?.minLength ?? schema.minLength;
  const max = rules?.maxLength ?? schema.maxLength;
  // A format or a pattern says more than a length does: no value of ours is sure to fit it.
  if (!rules && (schema.format !== undefined || schema.pattern !== undefined)) return [];
  const unique = hints.unique !== undefined && hints.unique !== false;
  const make = (length: number): Limit => ({
    title: `${name} of ${length} character${length === 1 ? "" : "s"}`,
    value: (run) => (rules ? passwordValue(rules, { length }) : textOf(run, length)),
  });
  const limits: Limit[] = [];
  // A short value cannot be kept different from every other test's.
  if (typeof min === "number" && min > 0 && !(unique && min < UNIQUE)) limits.push(make(min));
  if (typeof max === "number" && max !== min && !(unique && max < UNIQUE)) limits.push(make(max));
  return limits;
}

/** The length a run-unique value fits in, with room for a long run id. */
const UNIQUE = 40;

/**
 * Text of this length. A long one starts with a `unique()` value, so tests don't clash and what a
 * stopped run leaves can be found; a short one is made of that value's last characters.
 */
function textOf(run: RunContext, length: number): string {
  const unique = run.unique();
  return length >= unique.length
    ? unique.padEnd(length, "x")
    : unique
        .replace(/[^A-Za-z0-9]/g, "")
        .slice(-length)
        .padEnd(length, "x");
}

function numberLimits(name: string, schema: JsonSchema, type: "number" | "integer"): Limit[] {
  const multiple = typeof schema.multipleOf === "number" ? schema.multipleOf : undefined;
  const step = multiple ?? (type === "integer" ? 1 : 0.01);
  const bounded = (value: unknown): value is number =>
    typeof value === "number" && Math.abs(value) < UNBOUNDED;
  const { minimum, maximum, exclusiveMinimum, exclusiveMaximum } = schema;
  const values: number[] = [];
  // Past an exclusive limit by one step; onto the nearest multiple when there is one.
  const up = (value: number) => (multiple ? Math.ceil(round(value / multiple)) * multiple : value);
  const down = (value: number) =>
    multiple ? Math.floor(round(value / multiple)) * multiple : value;
  if (bounded(exclusiveMinimum)) values.push(up(round(exclusiveMinimum + step)));
  else if (bounded(minimum)) values.push(up(minimum));
  if (bounded(exclusiveMaximum)) values.push(down(round(exclusiveMaximum - step)));
  else if (bounded(maximum)) values.push(down(maximum));
  return [...new Set(values.map(round))].map((value) => ({
    title: `${name} of ${value}`,
    value: () => value,
  }));
}

async function accept(
  context: CaseContext,
  resource: Resource,
  operation: Write,
  field: string,
  limit: Limit,
  chosen: AnyRecord,
): Promise<void> {
  const name = nameOf(resource);
  const value = limit.value(context.run);
  const { top, paths } = splitFields({ ...chosen, [field]: value });
  const target =
    operation === "create" ? undefined : await resolveTarget(context, resource, operation);
  const built = await context.build(resource, { ...target?.params, ...top }, { operation });
  const body = applyCase(
    { ...withVersion(resource, target?.record, built.body as AnyRecord), ...top },
    paths,
    undefined,
    limit.title,
  );
  const client = target?.client ?? loose(context, resource, built.params);
  const expected = operation === "create" ? CREATED : CHANGED;
  const response = await context.step(`${operation} ${name} with ${limit.title}`, () =>
    answered(() =>
      operation === "create"
        ? client.create(body, { expect: expected })
        : client[operation](target?.id as RecordId, body, { expect: expected }),
    ),
  );
  context.assert.status(
    response,
    expected,
    `${operation} refused ${limit.title}, which the schema of its body allows.`,
  );
  const id = target?.id ?? client.idOf(response);
  const stored =
    id !== undefined && resource.operations.retrieve
      ? (await context.step(`read ${name} ${id} back`, () => client.retrieve(id, { expect: OK })))
          .body
      : response.body;
  const kept = getPath(stored, field);
  // A write-only field, such as a password, is not shown.
  if (kept === undefined) return;
  const same = compare(kept, value, sameValue(context)).length === 0;
  const cut = typeof kept === "string" && typeof value === "string" && kept.length < value.length;
  context.assert.ok(
    same,
    `${operation} accepted ${limit.title}, but stored ${cut ? `only ${kept.length} of them` : JSON.stringify(kept)}.`,
  );
}
