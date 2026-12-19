import type { ErrorCategory, FieldErrorKind, FieldIssue } from "./types.js";

/** Common codes used by DRF, Rails, Laravel, Pydantic, class-validator, Joi and RFC 9457 APIs. */
const CODE_KINDS: Readonly<Record<string, FieldErrorKind>> = {
  required: "required",
  missing: "required",
  presence: "required",
  blank: "blank",
  empty: "blank",
  null: "null",
  not_null: "null",
  max_length: "too_long",
  too_long: "too_long",
  string_too_long: "too_long",
  min_length: "too_short",
  too_short: "too_short",
  string_too_short: "too_short",
  max_value: "too_large",
  less_than_or_equal_to: "too_large",
  less_than_equal: "too_large",
  max: "too_large",
  min_value: "too_small",
  greater_than_or_equal_to: "too_small",
  greater_than_equal: "too_small",
  min: "too_small",
  invalid_choice: "invalid_choice",
  inclusion: "invalid_choice",
  enum: "invalid_choice",
  not_a_number: "invalid_type",
  not_an_integer: "invalid_type",
  invalid_type: "invalid_type",
  type: "invalid_type",
  type_error: "invalid_type",
  not_a_list: "invalid_type",
  invalid_format: "invalid_format",
  format: "invalid_format",
  pattern: "invalid_format",
  email: "invalid_format",
  unique: "duplicate",
  taken: "duplicate",
  duplicate: "duplicate",
  already_exists: "duplicate",
  does_not_exist: "unknown_reference",
  invalid_pk: "unknown_reference",
  not_found: "unknown_reference",
};

/** Default messages of popular frameworks, for backends that send no codes (e.g. DRF). */
const MESSAGE_KINDS: readonly (readonly [RegExp, FieldErrorKind])[] = [
  // Before "required": "A valid integer is required." is a type error.
  [
    /\bvalid (number|integer|boolean|string|list|array)\b|\bmust be an? (positive |non-negative |whole )?(number|integer|boolean|string|array|list)\b|\bexpected an? \w+\b/i,
    "invalid_type",
  ],
  [
    /\b(is|field) (is )?required\b|\bmust be present\b|can't be blank\b|\bis missing\b|\bno file was submitted\b/i,
    "required",
  ],
  [/\bmay not be blank\b|\bmust not be (blank|empty)\b|\bmay not be empty\b/i, "blank"],
  [/\bmay not be null\b|\bmust not be null\b/i, "null"],
  [
    /\bno more than \d+ characters?\b|\bis too long\b|\bmay not be greater than \d+ characters\b|\bat most \d+ characters?\b/i,
    "too_long",
  ],
  [
    /\bat least \d+ characters?\b|\bis too short\b|\bmust be at least \d+ characters\b/i,
    "too_short",
  ],
  [
    /\bless than or equal to\b|\bmay not be greater than\b|\bmust be less than\b|\bat most\b/i,
    "too_large",
  ],
  [/\bgreater than or equal to\b|\bmust be greater than\b|\bmust be at least\b/i, "too_small"],
  [
    /\bis not a valid choice\b|\bis not included in the list\b|\bmust be one of\b|\bselected .* is invalid\b/i,
    "invalid_choice",
  ],
  [
    /\balready exists\b|\bhas already been taken\b|\bmust (be unique|make a unique set)\b|\balready in use\b/i,
    "duplicate",
  ],
  [/\bdoes not exist\b|\bobject not found\b|\binvalid pk\b/i, "unknown_reference"],
  [
    /\bvalid (email|url|date|uuid|ip|format)\b|\bformat is invalid\b|\bdoes not match\b|\bmust match\b|\bis invalid\b|\bnot a valid\b/i,
    "invalid_format",
  ],
];

export function kindFromCode(code: string | undefined): FieldErrorKind | undefined {
  if (!code) return undefined;
  const key = code
    .replace(/([a-z])([A-Z])/g, "$1_$2")
    .replace(/[.\-\s]/g, "_")
    .toLowerCase();
  return CODE_KINDS[key] ?? CODE_KINDS[key.split("_").at(-1) ?? ""];
}

export function kindFromMessage(message: string): FieldErrorKind | undefined {
  return MESSAGE_KINDS.find(([pattern]) => pattern.test(message))?.[1];
}

/** Builds a `FieldIssue`, preferring the backend's code over its wording. */
export function fieldIssue(path: string, message: string, code?: string): FieldIssue {
  const kind = kindFromCode(code) ?? kindFromMessage(message) ?? "invalid";
  const limit = /\b(\d+(?:\.\d+)?)\b/.exec(message)?.[1];
  return {
    path,
    message,
    kind,
    ...(code !== undefined && { code }),
    ...(limit !== undefined && isLimitKind(kind) && { limit: Number(limit) }),
  };
}

function isLimitKind(kind: FieldErrorKind): boolean {
  return (
    kind === "too_long" || kind === "too_short" || kind === "too_large" || kind === "too_small"
  );
}

export function categoryFor(status: number, hasFields: boolean): ErrorCategory {
  if (status === 401) return "unauthenticated";
  if (status === 403) return "forbidden";
  if (status === 404) return "not_found";
  if (status === 409) return hasFields ? "validation" : "conflict";
  if (status === 429) return "rate_limited";
  if (status >= 500) return "server";
  if (status === 400 || status === 422)
    return hasFields || status === 422 ? "validation" : "client";
  return "client";
}
