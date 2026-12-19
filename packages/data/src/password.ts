import type { PasswordRules } from "@spectarum/core";

/**
 * Password rules written as a chain, for a schema's meta:
 *
 * ```ts
 * password: z.string().meta(password().length(12).uppercase().lowercase().digits(2).symbols())
 * ```
 *
 * Generated data meets every rule, and each rule gets an invalid case (too short, without a
 * digit, …). Each count is the fewest of that kind; leave a method out and that kind is not
 * required. The builder is the `password` hint itself: spread it, or pass it to `.meta()`.
 */
// A type, not an interface: `.meta()` takes an object with an index signature, which only type
// literals get implicitly.
export type PasswordBuilder = {
  /** The hint `.meta()` reads. */
  readonly password: PasswordRules;
  /** At least `min` characters (and at most `max`, when given). */
  length(min: number, max?: number): PasswordBuilder;
  /** At most `max` characters. */
  maxLength(max: number): PasswordBuilder;
  /** At least `count` (default 1) of A–Z. */
  uppercase(count?: number): PasswordBuilder;
  /** At least `count` (default 1) of a–z. */
  lowercase(count?: number): PasswordBuilder;
  /** At least `count` (default 1) of 0–9. */
  digits(count?: number): PasswordBuilder;
  /** At least `count` (default 1) symbols, from `set` when given (default `!@#$%^&*`). */
  symbols(count?: number, set?: string): PasswordBuilder;
};

/** Starts password rules: `password().length(12).uppercase().digits()`. */
export function password(rules: PasswordRules = {}): PasswordBuilder {
  const next = (more: PasswordRules) => password({ ...rules, ...more });
  const builder = { password: rules } as PasswordBuilder;
  // The methods are not enumerable, so `.meta(builder)` and `{ ...builder }` keep only the hint.
  Object.defineProperties(builder, {
    length: {
      value: (min: number, max?: number) =>
        next({ minLength: min, ...(max !== undefined && { maxLength: max }) }),
    },
    maxLength: { value: (max: number) => next({ maxLength: max }) },
    uppercase: { value: (count = 1) => next({ uppercase: count }) },
    lowercase: { value: (count = 1) => next({ lowercase: count }) },
    digits: { value: (count = 1) => next({ digits: count }) },
    symbols: {
      value: (count = 1, set?: string) =>
        next({ symbols: count, ...(set !== undefined && { symbolSet: set }) }),
    },
  });
  return Object.freeze(builder);
}
