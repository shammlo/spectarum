/**
 * What a password field must hold: a length and the least number of each kind of character.
 * Written on the schema as the `password` hint, most easily with `password()` from
 * `@spectarum/data`: `z.string().meta(password().length(12).uppercase().digits(2).symbols())`.
 */
export interface PasswordRules {
  /** The fewest characters. Defaults to 12, or the sum of the counts below when that is more. */
  readonly minLength?: number;
  /** The most characters, when the API has a limit. */
  readonly maxLength?: number;
  /** At least this many of A–Z. */
  readonly uppercase?: number;
  /** At least this many of a–z. */
  readonly lowercase?: number;
  /** At least this many of 0–9. */
  readonly digits?: number;
  /** At least this many symbols, from `symbolSet`. */
  readonly symbols?: number;
  /** The symbols the API accepts. Defaults to `!@#$%^&*`. */
  readonly symbolSet?: string;
}

/** The kinds of character a password rule can require. */
export type PasswordClass = "uppercase" | "lowercase" | "digits" | "symbols";

/** Every kind of character a password rule can require, in order. */
export const PASSWORD_CLASSES: readonly PasswordClass[] = [
  "uppercase",
  "lowercase",
  "digits",
  "symbols",
];

const DEFAULT_LENGTH = 12;

function alphabet(kind: PasswordClass, rules: PasswordRules): string {
  switch (kind) {
    case "uppercase":
      return "ABCDEFGHJKLMNPQRSTUVWXYZ";
    case "lowercase":
      return "abcdefghijkmnpqrstuvwxyz";
    case "digits":
      return "23456789";
    case "symbols":
      return rules.symbolSet ?? "!@#$%^&*";
  }
}

/** The length a valid password has: the minimum, raised to fit every required character. */
export function passwordLength(rules: PasswordRules): number {
  const required = PASSWORD_CLASSES.reduce((sum, kind) => sum + (rules[kind] ?? 0), 0);
  if (rules.maxLength !== undefined && required > rules.maxLength) {
    // No password can meet them: say so, rather than make one that breaks a rule.
    throw new RangeError(
      `password rules need ${required} characters, but maxLength is ${rules.maxLength}.`,
    );
  }
  const length = Math.max(rules.minLength ?? DEFAULT_LENGTH, required);
  return rules.maxLength === undefined ? length : Math.min(length, rules.maxLength);
}

/** What `passwordValue` takes: the randomness, and one rule to break. */
export interface PasswordValueOptions {
  /** A random whole number below `max`; without one the value is the same every time. */
  readonly random?: (max: number) => number;
  /** Leaves out every character of this kind, for a case that must be rejected. */
  readonly without?: PasswordClass;
  /** Another length, for a case that must be rejected (too short or too long). */
  readonly length?: number;
}

/**
 * A password that meets the rules, or breaks exactly one of them with `without` or `length`.
 * The required characters come first, then lowercase letters (or another allowed kind), then
 * they are shuffled.
 */
export function passwordValue(rules: PasswordRules, options: PasswordValueOptions = {}): string {
  let seed = 0;
  const random = options.random ?? ((max: number) => (seed++ * 7 + 3) % max);
  const allowed = PASSWORD_CLASSES.filter((kind) => kind !== options.without);
  const length = options.length ?? passwordLength(rules);
  const chars: string[] = [];
  const draw = (kind: PasswordClass) => {
    const letters = alphabet(kind, rules);
    chars.push(letters[random(letters.length)] as string);
  };
  for (const kind of allowed) {
    for (let i = 0; i < (rules[kind] ?? 0) && chars.length < length; i++) draw(kind);
  }
  const filler = allowed.includes("lowercase") ? "lowercase" : (allowed[0] ?? "lowercase");
  while (chars.length < length) draw(filler);
  for (let i = chars.length - 1; i > 0; i--) {
    const j = random(i + 1);
    [chars[i], chars[j]] = [chars[j] as string, chars[i] as string];
  }
  return chars.join("");
}

/** Reads a `password` hint: the rules object, or `true` for the defaults. */
export function passwordRulesOf(value: unknown): PasswordRules | undefined {
  if (value === true) return {};
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  const source = value as Record<string, unknown>;
  const rules: Record<string, unknown> = {};
  for (const key of ["minLength", "maxLength", ...PASSWORD_CLASSES] as const) {
    if (typeof source[key] === "number") rules[key] = source[key];
  }
  if (typeof source.symbolSet === "string" && source.symbolSet !== "") {
    rules.symbolSet = source.symbolSet;
  }
  return rules as PasswordRules;
}
