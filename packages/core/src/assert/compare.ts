import { isPlainObject, toCamelCase, toSnakeCase } from "../http/case.js";

/** One difference `compare` found. */
export interface Mismatch {
  /** Dotted path (`items.0.price`); empty for the value itself. */
  readonly path: string;
  /** The value expected at `path`. */
  readonly expected: unknown;
  /** The value found at `path`. */
  readonly actual: unknown;
  /** `missing`: the key is absent from the actual object. */
  readonly reason: "different" | "missing";
}

/** Which equivalent representations count as equal. Each rule is off unless set to `true`. */
export interface LenientRules {
  /** A number and a numeric string: `10.5` and `"10.50"`. */
  readonly numbers?: boolean;
  /** Enum-like tokens in any case: `DRAFT` and `draft`. */
  readonly case?: boolean;
  /** The same instant in different formats: `…T00:00:00Z` and `…T00:00:00.000Z`. */
  readonly dates?: boolean;
  /** camelCase and snake_case keys: `createdAt` and `created_at`. */
  readonly keys?: boolean;
}

/** `true` (every rule), `false` (exact, the default), or some rules: `{ numbers: true }`. */
export type Leniency = boolean | LenientRules;

/** How `compare` and the assertions compare values. */
export interface CompareOptions {
  /**
   * Treat equivalent representations as equal: numbers and numeric strings (`10.5` and
   * `"10.50"`), enum-like tokens in any case (`DRAFT` and `draft`), the same instant in
   * different date formats, and camelCase/snake_case keys. Defaults to `false` (or the
   * config's `assert.lenient`): values compare exactly. `true` turns every rule on,
   * `{ numbers: true }` one of them.
   */
  readonly lenient?: Leniency;
  /** Ignore keys of the actual object that are not expected. Defaults to `false`. */
  readonly partial?: boolean;
}

/** Lists every difference between `actual` and `expected` (empty when they match). */
export function compare(
  actual: unknown,
  expected: unknown,
  options: CompareOptions = {},
): Mismatch[] {
  const lenient = rulesOf(options.lenient);
  const partial = options.partial ?? false;
  const mismatches: Mismatch[] = [];
  const at = (base: string, key: string | number) => (base === "" ? String(key) : `${base}.${key}`);

  const walk = (a: unknown, e: unknown, path: string): void => {
    if (Array.isArray(e)) {
      if (!Array.isArray(a) || a.length !== e.length) {
        mismatches.push({ path, expected: e, actual: a, reason: "different" });
        return;
      }
      for (const [index, item] of e.entries()) walk(a[index], item, at(path, index));
      return;
    }
    if (isPlainObject(e)) {
      if (!isPlainObject(a)) {
        mismatches.push({ path, expected: e, actual: a, reason: "different" });
        return;
      }
      const matched = new Set<string>();
      for (const [key, value] of Object.entries(e)) {
        const actualKey = findKey(a, key, lenient);
        if (actualKey === undefined) {
          mismatches.push({
            path: at(path, key),
            expected: value,
            actual: undefined,
            reason: "missing",
          });
          continue;
        }
        matched.add(actualKey);
        walk(a[actualKey], value, at(path, key));
      }
      if (!partial) {
        for (const key of Object.keys(a)) {
          if (!matched.has(key)) {
            mismatches.push({
              path: at(path, key),
              expected: undefined,
              actual: a[key],
              reason: "different",
            });
          }
        }
      }
      return;
    }
    if (!scalarEqual(a, e, lenient)) {
      mismatches.push({ path, expected: e, actual: a, reason: "different" });
    }
  };

  walk(actual, expected, "");
  return mismatches;
}

type Rules = Required<LenientRules>;

/** Every rule, each off unless turned on. */
export function rulesOf(leniency: Leniency | undefined): Rules {
  if (leniency === true) return { numbers: true, case: true, dates: true, keys: true };
  if (leniency === undefined || leniency === false) {
    return { numbers: false, case: false, dates: false, keys: false };
  }
  return {
    numbers: leniency.numbers === true,
    case: leniency.case === true,
    dates: leniency.dates === true,
    keys: leniency.keys === true,
  };
}

function findKey(object: Record<string, unknown>, key: string, lenient: Rules): string | undefined {
  if (Object.hasOwn(object, key)) return key;
  if (!lenient.keys) return undefined;
  for (const candidate of [toCamelCase(key), toSnakeCase(key)]) {
    if (Object.hasOwn(object, candidate)) return candidate;
  }
  return undefined;
}

const NUMERIC = /^-?\d+(\.\d+)?$/;
const TOKEN = /^[A-Za-z][A-Za-z0-9_-]*$/;
const DATE_LIKE = /^\d{4}-\d{2}-\d{2}([T ][\d:.]+(Z|[+-]\d{2}:?\d{2})?)?$/;

function scalarEqual(actual: unknown, expected: unknown, lenient: Rules): boolean {
  if (Object.is(actual, expected)) return true;
  if (actual instanceof Date || expected instanceof Date) {
    return sameInstant(actual, expected);
  }
  if (lenient.numbers) {
    if (typeof actual === "number" && typeof expected === "string" && NUMERIC.test(expected)) {
      return actual === Number(expected);
    }
    if (typeof expected === "number" && typeof actual === "string" && NUMERIC.test(actual)) {
      return expected === Number(actual);
    }
  }
  if (typeof actual === "string" && typeof expected === "string") {
    if (lenient.case && TOKEN.test(actual) && TOKEN.test(expected)) {
      return actual.toLowerCase() === expected.toLowerCase();
    }
    if (lenient.dates && DATE_LIKE.test(actual) && DATE_LIKE.test(expected)) {
      return sameInstant(actual, expected);
    }
  }
  return false;
}

function sameInstant(a: unknown, b: unknown): boolean {
  const time = (value: unknown) =>
    value instanceof Date
      ? value.getTime()
      : typeof value === "string"
        ? Date.parse(value)
        : Number.NaN;
  const [x, y] = [time(a), time(b)];
  return !Number.isNaN(x) && x === y;
}
