import { type FakerLike, generate, makeFile, type Random, random } from "@spectarum/data";
import { fileFor, loadFaker } from "@spectarum/data/internal";
import type { FieldDef, FieldValue, OptionRef, ValueContext } from "./fields.js";
import type { RunnerContext } from "./locator.js";
import type { FormSpec } from "./spec.js";

/** What `formValues` takes: the seed, and how to make unique and faker values. */
export interface ValuesOptions {
  /** The same seed gives the same values. */
  readonly seed: string | number;
  /** Makes run-unique values; pass `run.unique` in a test. */
  readonly unique?: (label?: string) => string;
  /**
   * The faker for fields with a `faker` generator. Defaults to `@faker-js/faker` when it is
   * installed; `false` never loads it.
   */
  readonly faker?: FakerLike | false;
  /** What the runner adds to value and option functions, e.g. `page` and `api`. */
  readonly context?: RunnerContext;
}

/**
 * A valid value for every field, from its `value` or its constraints. Each field draws from its
 * own seeded stream, so adding a field leaves the others' values as they were. Fields are
 * resolved in order, and each function sees the values before it. Conditional fields get a value
 * too; a runner fills them only when their condition holds in the page.
 */
export async function formValues(
  spec: FormSpec,
  options: ValuesOptions,
): Promise<Record<string, FieldValue>> {
  const root = random(options.seed).fork("form");
  let uniques = 0;
  const unique =
    options.unique ??
    ((label?: string) =>
      `sp-${root.fork("unique").int(0, 0xffffff).toString(16)}-${++uniques}${label ? `-${label}` : ""}`);
  // Loaded only when a field asks for it, so forms without faker hints never import it.
  const hinted = Object.values(spec.fields).some((def) => def.faker !== undefined);
  const faker = hinted ? await loadFaker(options.faker) : undefined;
  const values: Record<string, FieldValue> = {};
  for (const [key, def] of Object.entries(spec.fields)) {
    const context = {
      ...(options.context as object),
      random: root.fork(key),
      unique,
      values: { ...values },
    } as ValueContext;
    values[key] = await fieldValue(key, def, context, faker);
  }
  return matched(spec, values, new Set());
}

/**
 * Stands for "not what the matched field holds" in a case's `set`: the field that must equal
 * another (`matches`) gets that field's value with its last character changed, worked out when
 * the form is filled.
 */
export const DIFFERENT = "\u0000spectarum:different";

/**
 * The values with every `matches` field resolved: a copy of the field it matches, unless `set`
 * gave it its own value; `DIFFERENT` becomes a value of the same length and kind that differs.
 */
export function matched(
  spec: FormSpec,
  values: Readonly<Record<string, FieldValue>>,
  set: ReadonlySet<string>,
): Record<string, FieldValue> {
  const out = { ...values };
  for (const [key, def] of Object.entries(spec.fields)) {
    if (def.matches === undefined) continue;
    const other = out[def.matches];
    if (out[key] === DIFFERENT) out[key] = differentFrom(other);
    else if (!set.has(key)) out[key] = other ?? null;
  }
  return out;
}

/** Text like `value`, its last character changed to another of the same kind. */
function differentFrom(value: FieldValue | undefined): string {
  const text = typeof value === "string" || typeof value === "number" ? String(value) : "";
  if (text === "") return "different";
  const last = text.at(-1) as string;
  const next = /[0-9]/.test(last)
    ? String((Number(last) + 1) % 10)
    : /[a-y]/i.test(last)
      ? String.fromCharCode(last.charCodeAt(0) + 1)
      : /[zZ]/.test(last)
        ? last === "z"
          ? "a"
          : "A"
        : last === "!"
          ? "?"
          : "!";
  return `${text.slice(0, -1)}${next}`;
}

/** A valid value for one field. */
export async function fieldValue(
  key: string,
  def: FieldDef,
  context: ValueContext,
  faker?: FakerLike,
): Promise<FieldValue> {
  if (def.value !== undefined) {
    return typeof def.value === "function" ? await def.value(context) : def.value;
  }
  const rng = context.random;
  const made = { seed: rng.seed, label: key, unique: context.unique, ...(faker && { faker }) };
  switch (def.kind) {
    case "text":
    case "password":
    case "search":
    case "textarea":
    case "email":
    case "url":
    case "phone":
      return generate({ ...stringSchema(def), ...hints(def) }, made) as string;
    case "number":
      return generate({ ...numberSchema(def), ...hints(def) }, made) as number;
    case "date":
      return formatDate(pick(rng, dateRange(def)));
    case "time":
      return formatTime(pick(rng, timeRange(def)));
    case "datetime":
      return formatDateTime(pick(rng, dateTimeRange(def)));
    case "select":
    case "radio": {
      const options = await optionsOf(key, def, context);
      return options ? rng.pick(options) : { any: rng.next() };
    }
    case "multiselect": {
      const options = await optionsOf(key, def, context);
      return options ? some(rng, options) : [{ any: rng.next() }];
    }
    case "checkbox":
    case "switch":
      return def.required || rng.chance();
    case "color":
      return `#${rng.int(0, 0xffffff).toString(16).padStart(6, "0")}`;
    case "file": {
      const { kind, type } = fileFor(def.accept ?? []);
      if (!def.multiple) return makeFile(kind, rng, type);
      const count = rng.int(1, Math.min(2, def.maxFiles ?? 2));
      return Array.from({ length: count }, (_, i) => makeFile(kind, rng.fork(String(i)), type));
    }
  }
}

/** The spec's options without the excluded ones; `undefined` when the page's options are used. */
async function optionsOf(
  key: string,
  def: FieldDef,
  context: ValueContext,
): Promise<readonly OptionRef[] | undefined> {
  if (def.options === undefined) return undefined;
  const all = typeof def.options === "function" ? await def.options(context) : def.options;
  const options = all.filter((option) => !excluded(def, option));
  if (options.length === 0) {
    throw new RangeError(
      `${key}: no option left to pick${all.length > 0 ? " after exclude()" : ""}.`,
    );
  }
  return options;
}

function excluded(def: FieldDef, option: OptionRef): boolean {
  const text = typeof option === "string" ? option : "label" in option ? option.label : undefined;
  if (text === undefined) return false;
  return (def.exclude ?? []).some((rule) =>
    typeof rule === "string" ? rule === text : rule.test(text),
  );
}

/** The data generator's hints for faker and unique values. */
function hints(def: FieldDef): Record<string, unknown> {
  return {
    ...(def.faker !== undefined && { faker: def.faker }),
    ...(def.unique !== undefined && def.unique !== false && { unique: def.unique }),
    ...(def.phone !== undefined && { phone: def.phone }),
  };
}

/** Password fields with no length get a long enough one, so strength rules the spec does not state pass. */
const PASSWORD_LENGTH = 16;
/** A plain phone number, for phone fields with no pattern and no faker generator. */
const PHONE = "^[0-9]{10}$";

function stringSchema(def: FieldDef): Record<string, unknown> {
  let minLength = def.minLength ?? (def.required ? 1 : 0);
  if (def.kind === "password" && def.minLength === undefined) {
    minLength = Math.min(PASSWORD_LENGTH, def.maxLength ?? PASSWORD_LENGTH);
  }
  return {
    type: "string",
    minLength,
    ...(def.maxLength !== undefined && { maxLength: def.maxLength }),
    ...(def.kind === "email" && { format: "email" }),
    ...(def.kind === "url" && { format: "uri" }),
    ...(def.pattern !== undefined && { pattern: def.pattern.source }),
    ...(def.kind === "phone" &&
      def.pattern === undefined &&
      def.faker === undefined &&
      def.phone === undefined && { pattern: PHONE }),
  };
}

function numberSchema(def: FieldDef): Record<string, unknown> {
  const integer = def.step === undefined || Number.isInteger(def.step);
  return {
    type: integer ? "integer" : "number",
    ...(typeof def.min === "number" && { minimum: def.min }),
    ...(typeof def.max === "number" && { maximum: def.max }),
    ...(def.step !== undefined && def.step !== 1 && { multipleOf: def.step }),
  };
}

/** 1 to 3 distinct options, in the spec's order. */
function some(rng: Random, options: readonly OptionRef[]): OptionRef[] {
  const count = rng.int(1, Math.min(3, options.length));
  const chosen = new Set<number>();
  while (chosen.size < count) chosen.add(rng.int(0, options.length - 1));
  return [...chosen].sort((a, b) => a - b).map((index) => options[index] as OptionRef);
}

function pick(rng: Random, [low, high]: readonly [number, number]): number {
  return rng.int(low, high);
}

// Dates are calendar dates, not instants: they are counted in days (and minutes) in UTC only so
// that no time zone can move them. "2024-01-31" is the 31st everywhere.
const DAY = 86_400_000;
const YEAR = 365;
/** With no bounds, dates fall in a fixed window, so the same seed gives the same date every year. */
const DEFAULT_DATES = ["2000-01-01", "2030-12-31"] as const;

/** A range of days from optional bounds; one bound alone gives a year beside it. */
function dateRange(def: FieldDef): [number, number] {
  return range(def, parseDate, YEAR, DEFAULT_DATES.map(parseDate) as [number, number]);
}

function timeRange(def: FieldDef): [number, number] {
  // A day has no time before 00:00 or after 23:59: one bound alone gives the rest of the day.
  const [low, high] = range(def, parseTime, 24 * 60 - 1, [0, 24 * 60 - 1]);
  return [Math.max(low, 0), Math.min(high, 24 * 60 - 1)];
}

function dateTimeRange(def: FieldDef): [number, number] {
  const [low, high] = DEFAULT_DATES.map(parseDate) as [number, number];
  return range(def, parseDateTime, YEAR * 24 * 60, [low * 24 * 60, high * 24 * 60 + 24 * 60 - 1]);
}

function range(
  def: FieldDef,
  parse: (text: string) => number,
  span: number,
  fallback: [number, number],
): [number, number] {
  const min = typeof def.min === "string" ? parse(def.min) : undefined;
  const max = typeof def.max === "string" ? parse(def.max) : undefined;
  if (min !== undefined && max !== undefined) return [min, max];
  if (min !== undefined) return [min, min + span];
  if (max !== undefined) return [max - span, max];
  return fallback;
}

/** Days since 1970-01-01. */
export function parseDate(text: string): number {
  const [year, month, day] = text.split("-").map(Number) as [number, number, number];
  return Date.UTC(year, month - 1, day) / DAY;
}

export function formatDate(days: number): string {
  return new Date(days * DAY).toISOString().slice(0, 10);
}

/** Minutes since midnight. */
export function parseTime(text: string): number {
  const [hours, minutes] = text.split(":").map(Number) as [number, number];
  return hours * 60 + minutes;
}

export function formatTime(minutes: number): string {
  const wrapped = ((minutes % 1440) + 1440) % 1440;
  return `${pad(Math.floor(wrapped / 60))}:${pad(wrapped % 60)}`;
}

/** Minutes since 1970-01-01T00:00. */
export function parseDateTime(text: string): number {
  const [date = "", time = ""] = text.split("T");
  return parseDate(date) * 1440 + parseTime(time);
}

export function formatDateTime(minutes: number): string {
  return `${formatDate(Math.floor(minutes / 1440))}T${formatTime(minutes)}`;
}

function pad(value: number): string {
  return String(value).padStart(2, "0");
}
