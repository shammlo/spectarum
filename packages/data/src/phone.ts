import type { PhoneShape } from "@spectarum/core";

/**
 * A phone number's shape, written as a chain for a schema's meta:
 *
 * ```ts
 * phoneNumber: z.string().regex(/^\d{4,15}$/).meta(phone().prefix("7").length(10).unique())
 * ```
 *
 * Generated numbers are the prefix, then digits up to the length: `7` and 9 digits here. With
 * `unique()`, the digits are the run's unique value, so no two tests make the same number, and
 * the field gets a duplicate case like any unique field. It shapes generated data only: the
 * invalid cases still come from the schema's own pattern and lengths, which say what the API
 * rejects. The builder is the hint itself: pass it to `.meta()`.
 */
// A type, not an interface: `.meta()` takes an object with an index signature, which only type
// literals get implicitly.
export type PhoneBuilder = {
  /** The hint `.meta()` reads. */
  readonly phone: PhoneShape;
  /** What it starts with: `"7"`, `"07"`, `"+9647"`. */
  prefix(prefix: string): PhoneBuilder;
  /** Its length, prefix included (default 10). */
  length(length: number): PhoneBuilder;
  /** No two tests in a run make the same number; `label` names it, as `unique()` does. */
  unique(label?: string): PhoneBuilder;
};

/** Starts a phone number's shape: `phone().prefix("7").length(10).unique()`. */
export function phone(shape: PhoneShape = {}): PhoneBuilder {
  const next = (more: PhoneShape) => phone({ ...shape, ...more });
  const builder = { phone: shape } as PhoneBuilder;
  // The methods are not enumerable, so `.meta(builder)` and `{ ...builder }` keep only the hint.
  Object.defineProperties(builder, {
    prefix: { value: (prefix: string) => next({ prefix }) },
    length: { value: (length: number) => next({ length }) },
    unique: { value: (label?: string) => next({ unique: label ?? true }) },
  });
  return Object.freeze(builder);
}
