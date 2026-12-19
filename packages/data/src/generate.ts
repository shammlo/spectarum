import type { DataHints, JsonSchema, PasswordRules, PhoneShape } from "@spectarum/core";
import {
  compactUnique,
  hintsOf,
  jsonSchemaOf,
  passwordLength,
  passwordValue,
  resolve,
  uniqueDigits,
} from "@spectarum/core/internal";
import { fileFor, isFileKind, makeFile } from "./files.js";
import { formatValue } from "./formats.js";
import { PatternError, patternGenerator } from "./pattern.js";
import { type Random, random } from "./random.js";
import { text, word } from "./words.js";

/** What `faker` hints need from `@faker-js/faker`: its `faker` export, or any `Faker` instance. */
export interface FakerLike {
  /** Seeds the generator; faker's own `seed()`. */
  seed(seed?: number): unknown;
}

/** What `generate` takes: the seed, and how to make unique and faker values. */
export interface GenerateOptions {
  /** The same seed gives the same data. */
  readonly seed: string | number;
  /** Makes run-unique values for `unique` hints; pass `run.unique` in a test. */
  readonly unique?: (label?: string) => string;
  /** Needed for `faker` hints: `import { faker } from "@faker-js/faker"`. */
  readonly faker?: FakerLike;
  /** Fill optional fields too (`"include"`, the default) or leave them out. */
  readonly optional?: "include" | "omit";
  /** Top-level fields to leave out, such as those `dependsOn` fills. */
  readonly omit?: readonly string[];
  /** Names the data in messages: `"products"` gives `products.sku: …`. */
  readonly label?: string;
}

/** A schema asks for something that cannot be generated; the message says which field and why. */
export class GenerateError extends Error {
  /** Always `"GenerateError"`. */
  override readonly name = "GenerateError";
}

/** Tries a constrained field gets before giving up with a message naming it. */
const ATTEMPTS = 50;
/** How deep a recursive schema is followed before optional branches stop. */
const MAX_DEPTH = 6;
const NUMBER_SPAN = 1000;

/**
 * A value valid for `schema`: a JSON Schema, or a schema with Standard JSON Schema (zod ≥ 4.2,
 * arktype). Each field draws from its own seeded stream, so adding a field leaves the others as
 * they were.
 */
export function generate(schema: unknown, options: GenerateOptions): unknown {
  const label = options.label ?? "data";
  const json = toJsonSchema(schema, label);
  return new Generator(json, options).value(json, label, random(options.seed).fork("data"), 0);
}

/** Converting a schema is the slow part, and a resource's create schema never changes. */
const converted = new WeakMap<object, JsonSchema | undefined>();

function toJsonSchema(schema: unknown, label: string): JsonSchema {
  if (typeof schema !== "object" || schema === null) {
    throw new GenerateError(`${label}: expected a schema, got ${String(schema)}.`);
  }
  if (!("~standard" in schema)) return schema as JsonSchema;
  if (!converted.has(schema)) converted.set(schema, jsonSchemaOf(schema));
  const json = converted.get(schema);
  if (!json) {
    throw new GenerateError(
      `${label}: this schema cannot be read as JSON Schema. Use a library with Standard JSON Schema (zod ≥ 4.2, arktype).`,
    );
  }
  return json;
}

class Generator {
  private uniques = 0;

  constructor(
    private readonly root: JsonSchema,
    private readonly options: GenerateOptions,
  ) {}

  value(node: JsonSchema, path: string, rng: Random, depth: number): unknown {
    const { schema, nullable } = resolve(node, this.root);
    if (nullable && Object.keys(schema).length === 0) return null; // a recursive reference
    const hints = hintsOf(schema);
    if ("static" in hints) return hints.static;
    if (hints.file !== undefined || schema.format === "binary")
      return this.file(schema, hints, path, rng);
    if (hints.password !== undefined) return this.password(schema, hints.password, path, rng);
    if (hints.phone !== undefined) return this.phone(schema, hints.phone, hints.unique, path, rng);
    if (hints.unique !== undefined) return this.unique(schema, hints.unique, path);
    if (hints.faker !== undefined) return this.faker(schema, hints.faker, path, rng);
    if ("const" in schema) return schema.const;
    if (Array.isArray(schema.enum)) {
      const values = nullable ? schema.enum : schema.enum.filter((value) => value !== null);
      return rng.pick(values.length > 0 ? values : schema.enum);
    }
    if (Array.isArray(schema.allOf)) {
      const { allOf, ...rest } = schema;
      const merged = Object.assign(
        {},
        rest,
        ...(allOf as JsonSchema[]).map((part) => resolve(part, this.root).schema),
      ) as JsonSchema;
      return this.value(merged, path, rng, depth);
    }
    for (const key of ["anyOf", "oneOf"] as const) {
      const branches = schema[key];
      if (Array.isArray(branches) && branches.length > 0) {
        const { [key]: _branches, ...rest } = schema;
        const branch = rng.pick(branches as JsonSchema[]);
        return this.value({ ...rest, ...branch }, path, rng, depth);
      }
    }
    switch (typeOf(schema)) {
      case "object":
        return this.object(schema, path, rng, depth);
      case "array":
        return this.array(schema, path, rng, depth);
      case "integer":
        return this.number(schema, true, path, rng);
      case "number":
        return this.number(schema, false, path, rng);
      case "boolean":
        return rng.chance();
      case "null":
        return null;
      default:
        return this.string(schema, path, rng);
    }
  }

  private object(schema: JsonSchema, path: string, rng: Random, depth: number): unknown {
    const properties = (schema.properties ?? {}) as Record<string, JsonSchema>;
    const required = new Set(Array.isArray(schema.required) ? (schema.required as string[]) : []);
    const omit = depth === 0 ? new Set(this.options.omit) : new Set<string>();
    const result: Record<string, unknown> = {};
    for (const [name, property] of Object.entries(properties)) {
      if (omit.has(name)) continue;
      const optional = !required.has(name);
      if (optional && (this.options.optional === "omit" || depth >= MAX_DEPTH)) continue;
      result[name] = this.value(property, `${path}.${name}`, rng.fork(name), depth + 1);
    }
    const extra = schema.additionalProperties;
    if (Object.keys(properties).length === 0 && typeof extra === "object" && extra !== null) {
      const names = (schema.propertyNames ?? {}) as JsonSchema;
      const count = rng.int(1, 2);
      for (let i = 0; i < count; i++) {
        const fork = rng.fork(`#${i}`);
        const key =
          Object.keys(names).length > 0
            ? String(this.string(names, `${path} key`, fork))
            : word(fork);
        result[key] = this.value(extra as JsonSchema, `${path}.${key}`, fork, depth + 1);
      }
    }
    return result;
  }

  private array(schema: JsonSchema, path: string, rng: Random, depth: number): unknown[] {
    const prefix = Array.isArray(schema.prefixItems) ? (schema.prefixItems as JsonSchema[]) : [];
    const items = schema.items as JsonSchema | false | undefined;
    const tuple = prefix.map((item, i) =>
      this.value(item, `${path}[${i}]`, rng.fork(`${i}`), depth + 1),
    );
    if (items === false || items === undefined) return tuple;
    const min = Math.max(numberOr(schema.minItems, depth >= MAX_DEPTH ? 0 : 1), tuple.length);
    // Different items can't outnumber the values an item can take (an enum of two, a boolean).
    const distinct = schema.uniqueItems === true ? this.choices(items) : Infinity;
    const max = Math.max(min, Math.min(numberOr(schema.maxItems, min + 2), distinct));
    const count = rng.int(min, depth >= MAX_DEPTH ? min : Math.min(max, min + 2));
    const result = [...tuple];
    const seen = new Set(result.map((value) => JSON.stringify(value)));
    for (let i = tuple.length, tries = 0; result.length < count; i++, tries++) {
      if (tries > count * ATTEMPTS) {
        throw new GenerateError(`${path}: could not make ${count} different items.`);
      }
      const value = this.value(items, `${path}[${result.length}]`, rng.fork(`${i}`), depth + 1);
      if (schema.uniqueItems === true) {
        const key = JSON.stringify(value);
        if (seen.has(key)) continue;
        seen.add(key);
      }
      result.push(value);
    }
    return result;
  }

  /** How many different values an item can take: an enum's or a const's, a boolean's; else any. */
  private choices(node: JsonSchema): number {
    const { schema } = resolve(node, this.root);
    if ("const" in schema) return 1;
    if (Array.isArray(schema.enum)) return new Set(schema.enum.map((v) => JSON.stringify(v))).size;
    if (schema.type === "boolean") return 2;
    return Infinity;
  }

  private number(schema: JsonSchema, integer: boolean, path: string, rng: Random): number {
    const multipleOf = typeof schema.multipleOf === "number" ? schema.multipleOf : undefined;
    const step = multipleOf ?? (integer ? 1 : 0.01);
    const decimals = decimalsOf(step);
    const units = (value: number): number => value / step;
    let low =
      typeof schema.minimum === "number" ? Math.ceil(units(schema.minimum) - 1e-9) : -Infinity;
    let high =
      typeof schema.maximum === "number" ? Math.floor(units(schema.maximum) + 1e-9) : Infinity;
    if (typeof schema.exclusiveMinimum === "number") {
      low = Math.max(low, Math.floor(units(schema.exclusiveMinimum) + 1e-9) + 1);
    }
    if (typeof schema.exclusiveMaximum === "number") {
      high = Math.min(high, Math.ceil(units(schema.exclusiveMaximum) - 1e-9) - 1);
    }
    if (low > high)
      throw new GenerateError(`${path}: no ${integer ? "integer" : "number"} fits its range.`);
    // Prefer small, positive values (1 to 1000) where the range allows, as a person would type.
    const span = Math.ceil(NUMBER_SPAN / step);
    let from = Math.max(low, Math.ceil(units(integer ? 1 : 0)));
    let to = Math.min(high, from + span);
    if (from > to) {
      // The whole range is below the preferred window: stay near its top.
      to = high;
      from = Math.max(low, high - span);
    }
    const value = rng.int(from, to) * step;
    return Number(value.toFixed(decimals));
  }

  private string(schema: JsonSchema, path: string, rng: Random): string {
    const minLength = numberOr(schema.minLength, 0);
    const maxLength = numberOr(schema.maxLength, Infinity);
    const pattern =
      typeof schema.pattern === "string" ? this.pattern(schema.pattern, path) : undefined;
    const fits = (value: string): boolean =>
      value.length >= minLength && value.length <= maxLength && (pattern?.matches(value) ?? true);
    const format = typeof schema.format === "string" ? schema.format : undefined;
    const fromFormat = format === undefined ? undefined : formatValue(format, rng);
    let make: (attempt: Random) => string;
    if (fromFormat !== undefined && format !== undefined) {
      if (fits(fromFormat)) return fromFormat;
      // The pattern narrows the format, e.g. a UUID's version as zod's uuidv7() writes it: try
      // the UUID's other versions (lower case, as APIs store them), then the pattern itself.
      const versioned = (value: string) =>
        format === "uuid" || format === "guid"
          ? ["4", "7", "1", "2", "3", "5", "6", "8"]
              .map((v) => `${value.slice(0, 14)}${v}${value.slice(15)}`)
              .find(fits)
          : undefined;
      const fitting = versioned(fromFormat);
      if (fitting !== undefined) return fitting;
      make = (attempt) => {
        const value = formatValue(format, attempt) as string;
        return versioned(value) ?? (pattern ? pattern.generate(attempt) : value);
      };
    } else if (pattern) {
      make = (attempt) => pattern.generate(attempt);
    } else if (format !== undefined) {
      throw new GenerateError(
        `${path}: unknown format "${format}". Give it a \`faker\` or \`static\` hint, or set it in \`sample\`.`,
      );
    } else {
      const low = Math.max(minLength, Math.min(6, maxLength));
      const high = Math.max(low, Math.min(maxLength, Math.max(minLength, 24)));
      make = (attempt) => text(attempt, low, high);
    }
    for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
      const value = make(rng.fork(`try${attempt}`));
      if (fits(value)) return value;
    }
    throw new GenerateError(
      `${path}: could not generate ${describe(schema)}. Set it in \`sample\`.`,
    );
  }

  private pattern(source: string, path: string): ReturnType<typeof patternGenerator> {
    try {
      return patternGenerator(source);
    } catch (error) {
      if (!(error instanceof PatternError)) throw error;
      throw new GenerateError(
        `${path}: ${error.message} Give it a \`faker\` hint, or set it in \`sample\`.`,
      );
    }
  }

  /** A password that meets its rules and the schema's own length and pattern. */
  private password(schema: JsonSchema, stated: PasswordRules, path: string, rng: Random): string {
    const rules: PasswordRules = {
      ...(typeof schema.minLength === "number" && { minLength: schema.minLength }),
      ...(typeof schema.maxLength === "number" && { maxLength: schema.maxLength }),
      ...stated,
    };
    const pattern =
      typeof schema.pattern === "string" ? new RegExp(schema.pattern, "u") : undefined;
    try {
      passwordLength(rules);
    } catch (error) {
      throw new GenerateError(`${path}: ${(error as Error).message}`);
    }
    for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
      const fork = rng.fork(`password#${attempt}`);
      const value = passwordValue(rules, { random: (max) => fork.int(0, max - 1) });
      if (pattern?.test(value) ?? true) return value;
    }
    throw new GenerateError(
      `${path}: no password with these rules matches /${String(schema.pattern)}/. Set \`symbolSet\` to the symbols it allows, or set it in \`sample\`.`,
    );
  }

  /** A phone number: the prefix, then digits (the run's unique digits for a unique one). */
  private phone(
    schema: JsonSchema,
    shape: PhoneShape,
    unique: boolean | string | undefined,
    path: string,
    rng: Random,
  ): string {
    const prefix = shape.prefix ?? "";
    const length = shape.length ?? 10;
    const count = length - prefix.length;
    const least = 6; // two for the worker, four for the counter
    if (!Number.isInteger(length) || count < (unique ? least : 1)) {
      throw new GenerateError(
        `${path}: phone() of length ${length} leaves ${count} digits after "${prefix}"; ${unique ? `a unique number needs at least ${least}` : "it needs at least 1"}.`,
      );
    }
    let digits: string;
    if (unique) {
      const label = typeof unique === "string" ? unique : undefined;
      const token = this.options.unique?.(label);
      // Without a run (plain generate()), the seed and a counter keep this call's numbers apart.
      digits =
        (token && uniqueDigits(token)) ??
        `${rng.fork("phone").int(0, 999_999)}${String(++this.uniques).padStart(4, "0")}`;
      digits = digits.slice(-count).padStart(count, "0");
    } else {
      const fork = rng.fork("phone");
      digits = Array.from({ length: count }, () => String(fork.int(0, 9))).join("");
    }
    const value = `${prefix}${digits}`;
    const pattern =
      typeof schema.pattern === "string" ? new RegExp(schema.pattern, "u") : undefined;
    const minLength = numberOr(schema.minLength, 0);
    const maxLength = numberOr(schema.maxLength, Infinity);
    if (!(pattern?.test(value) ?? true) || value.length < minLength || value.length > maxLength) {
      throw new GenerateError(
        `${path}: phone() made "${value}", which does not fit ${describe(schema)}. Change its prefix or length.`,
      );
    }
    return value;
  }

  /**
   * A unique value for a digit pattern (`^07\d{9}$`, `^\+9647[5789]\d{8}$`): a value the pattern
   * makes, with its last digits replaced by the unique value's digits. As many as fit are kept,
   * and never fewer than the worker and counter, so values stay apart within the run.
   */
  private digitUnique(token: string, schema: JsonSchema, path: string): string | undefined {
    const digits = uniqueDigits(token);
    if (digits === undefined || typeof schema.pattern !== "string") return undefined;
    const pattern = new RegExp(schema.pattern, "u");
    const generator = this.pattern(schema.pattern, path);
    const minLength = numberOr(schema.minLength, 0);
    const maxLength = numberOr(schema.maxLength, Infinity);
    const fits = (value: string) =>
      value.length >= minLength && value.length <= maxLength && pattern.test(value);
    const least = 6; // two for the worker, four for the counter
    for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
      const sample = generator.generate(random(this.options.seed).fork(`${path}#${attempt}`));
      const positions = [...sample].flatMap((char, index) => (/\d/.test(char) ? [index] : []));
      for (let keep = Math.min(positions.length, digits.length); keep >= least; keep--) {
        const chars = [...sample];
        const tail = digits.slice(-keep);
        positions.slice(-keep).forEach((at, i) => {
          chars[at] = tail[i] as string;
        });
        const value = chars.join("");
        if (fits(value)) return value;
      }
    }
    return undefined;
  }

  private unique(schema: JsonSchema, hint: boolean | string, path: string): string {
    const token = this.options.unique
      ? this.options.unique(typeof hint === "string" ? hint : undefined)
      : `sp-${random(this.options.seed).fork(path).int(0, 0xffffff).toString(16)}-${++this.uniques}${typeof hint === "string" ? `-${hint}` : ""}`;
    const compact = compactUnique(token);
    const candidates =
      schema.format === "email"
        ? [`${token}@example.test`]
        : schema.format === "uri" || schema.format === "url"
          ? [`https://example.test/${token}`]
          : [
              token,
              token.toUpperCase(),
              token.replaceAll("-", "_"),
              compact,
              compact.toUpperCase(),
            ];
    const minLength = numberOr(schema.minLength, 0);
    const maxLength = numberOr(schema.maxLength, Infinity);
    const pattern =
      typeof schema.pattern === "string" ? new RegExp(schema.pattern, "u") : undefined;
    const fit =
      candidates.find(
        (value) =>
          value.length >= minLength && value.length <= maxLength && (pattern?.test(value) ?? true),
      ) ?? (pattern ? this.digitUnique(token, schema, path) : undefined);
    if (fit === undefined) {
      throw new GenerateError(
        `${path}: the unique value "${token}" cannot be shaped to fit ${describe(schema)}. Set it in \`sample\`, from \`unique()\`.`,
      );
    }
    return fit;
  }

  private faker(schema: JsonSchema, generator: string, path: string, rng: Random): unknown {
    const faker = this.options.faker;
    if (!faker) {
      throw new GenerateError(
        `${path}: the hint faker "${generator}" needs a faker, and none was given (faker: false, or generate() without one). Pass faker, or remove the hint.`,
      );
    }
    let target: unknown = faker;
    for (const part of generator.split("."))
      target = (target as Record<string, unknown> | undefined)?.[part];
    if (typeof target !== "function") {
      throw new GenerateError(
        `${path}: faker has no generator "${generator}" (try "person.firstName").`,
      );
    }
    const minLength = numberOr(schema.minLength, 0);
    const maxLength = numberOr(schema.maxLength, Infinity);
    const pattern =
      typeof schema.pattern === "string" ? new RegExp(schema.pattern, "u") : undefined;
    for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
      faker.seed(rng.int(0, 2 ** 31 - 1));
      const value: unknown = (target as () => unknown)();
      if (typeof value !== "string") return value;
      if (
        value.length >= minLength &&
        value.length <= maxLength &&
        (pattern?.test(value) ?? true)
      ) {
        return value;
      }
    }
    throw new GenerateError(
      `${path}: faker "${generator}" gave nothing that fits ${describe(schema)}.`,
    );
  }

  private file(schema: JsonSchema, hints: DataHints, path: string, rng: Random): File {
    if (hints.file !== undefined) {
      if (!isFileKind(hints.file)) {
        throw new GenerateError(
          `${path}: unknown file kind "${hints.file}" (image, pdf, text, csv or json).`,
        );
      }
      return makeFile(hints.file, rng);
    }
    const { kind, type } = fileFor(mediaTypesOf(schema));
    return makeFile(kind, rng, type);
  }
}

/** The media types a file field accepts: `contentMediaType`, or one per `anyOf`/`oneOf` branch. */
function mediaTypesOf(schema: JsonSchema): string[] {
  const own = typeof schema.contentMediaType === "string" ? [schema.contentMediaType] : [];
  const branches = [schema.anyOf, schema.oneOf].flatMap((list) =>
    Array.isArray(list) ? (list as JsonSchema[]) : [],
  );
  return [...own, ...branches.flatMap(mediaTypesOf)];
}

function typeOf(schema: JsonSchema): string | undefined {
  const type = Array.isArray(schema.type) ? schema.type.find((t) => t !== "null") : schema.type;
  if (typeof type === "string") return type;
  if ("properties" in schema || "additionalProperties" in schema) return "object";
  if ("items" in schema || "prefixItems" in schema) return "array";
  if ("minimum" in schema || "maximum" in schema || "multipleOf" in schema) return "number";
  return undefined;
}

function numberOr(value: unknown, fallback: number): number {
  return typeof value === "number" ? value : fallback;
}

function decimalsOf(step: number): number {
  const text = step.toString();
  const exponent = /e-(\d+)$/.exec(text);
  if (exponent) return Number(exponent[1]);
  return text.includes(".") ? (text.split(".")[1] as string).length : 0;
}

/** "a string of 3 to 32 characters matching /^[A-Z]+$/", for messages. */
function describe(schema: JsonSchema): string {
  const parts = ["a string"];
  const min = schema.minLength;
  const max = schema.maxLength;
  if (typeof min === "number" && typeof max === "number")
    parts.push(`of ${min} to ${max} characters`);
  else if (typeof min === "number") parts.push(`of at least ${min} characters`);
  else if (typeof max === "number") parts.push(`of at most ${max} characters`);
  if (typeof schema.format === "string") parts.push(`in format ${schema.format}`);
  if (typeof schema.pattern === "string") parts.push(`matching /${schema.pattern}/`);
  return parts.join(" ");
}
