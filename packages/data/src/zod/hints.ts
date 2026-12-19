import type { PasswordRules, PhoneShape } from "@spectarum/core";
import type { PasswordBuilder } from "../password.js";
import type { PhoneBuilder } from "../phone.js";
import type { FakerPath } from "./faker-path.js";

/**
 * How Spectarum fills and tests a field: what `.meta()` would carry, typed. `T` is the field's
 * value, for `static`.
 */
export interface FieldHints<T = unknown> {
  /** A faker generator, seeded: `"person.lastName"`. The editor lists them. */
  readonly faker?: FakerPath;
  /** Always this value: one of the field's own type, or `null` for a field made `.nullable()`. */
  readonly static?: T | null;
  /**
   * A run-unique value, and a `rejects duplicate` case. A string is its label (`"sku"`);
   * `{ scope }` makes it unique within other fields only, e.g. a name per warehouse.
   */
  readonly unique?:
    | boolean
    | string
    | { readonly scope?: string | readonly string[]; readonly label?: string };
  /** Fields that must be sent with this one, each optional on its own; each gets a case. */
  readonly requiredWith?: string | readonly string[];
  /**
   * A password that meets these rules, and a case per rule: `password().length(8, 72).digits()`,
   * the rules themselves, or `true` for the defaults.
   */
  readonly password?: PasswordBuilder | PasswordRules | true;
  /** A phone number's shape: `phone().prefix("7").length(10).unique()`, or the shape itself. */
  readonly phone?: PhoneBuilder | PhoneShape | true;
  /** A small valid file of this kind, sent as multipart: `"image"`, `"pdf"`, `"text"`. */
  readonly file?: string;
}

/** The hints an array of `T` takes. */
export interface ArrayHints<T = unknown> {
  /** No two items alike: generated arrays hold distinct items. */
  readonly uniqueItems?: boolean;
  /** Always this value, or `null` for an array made `.nullable()`. */
  readonly static?: readonly T[] | null;
}

const KEYS = new Set([
  "faker",
  "static",
  "unique",
  "requiredWith",
  "password",
  "phone",
  "file",
  "uniqueItems",
]);

/** `password()` and `phone()` are their hint, `{ password: rules }`: the hint takes the rules. */
function fromBuilder(key: string, value: unknown): unknown {
  return (key === "password" || key === "phone") &&
    typeof value === "object" &&
    value !== null &&
    Object.hasOwn(value, key)
    ? (value as Record<string, unknown>)[key]
    : value;
}

/**
 * Splits a constructor's options into Zod's own (or its message string) and Spectarum's hints,
 * which go to `.meta()`. A hint key present with `undefined` is kept only for `static`.
 */
export function splitHints(
  params: unknown,
): [zodParams: unknown, hints: Record<string, unknown> | undefined] {
  if (typeof params !== "object" || params === null) return [params, undefined];
  const own: Record<string, unknown> = {};
  const hints: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(params)) {
    if (!KEYS.has(key)) own[key] = value;
    else if (value !== undefined || key === "static") hints[key] = fromBuilder(key, value);
  }
  return [
    Object.keys(own).length > 0 ? own : undefined,
    Object.keys(hints).length > 0 ? hints : undefined,
  ];
}
