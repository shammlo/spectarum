import type { Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";

/**
 * Error formats the demo API can speak. Real backends differ here, which is why
 * Spectarum has pluggable error adapters; the demo lets tests exercise both.
 *
 * - `drf`     — Django REST Framework style: `{ "name": ["This field is required."] }`,
 *               `{ "detail": "Not found." }`
 * - `problem` — RFC 9457 problem details with per-field `errors[]` (code + pointer)
 */
export type ErrorFormat = "drf" | "problem";

export type FieldErrorCode =
  | "required"
  | "blank"
  | "null"
  | "max_length"
  | "min_length"
  | "min_value"
  | "max_value"
  | "incorrect_type"
  | "invalid"
  | "invalid_choice"
  | "not_a_number"
  | "not_an_integer"
  | "not_a_list"
  | "empty"
  | "unique"
  | "does_not_exist";

export interface FieldError {
  /** Path to the field, e.g. `["items", 0, "quantity"]`. */
  readonly path: readonly (string | number)[];
  readonly code: FieldErrorCode;
  readonly message: string;
}

export class ApiError extends Error {
  constructor(
    readonly status: ContentfulStatusCode,
    message: string,
    readonly code: string,
    readonly fields: readonly FieldError[] = [],
    /** Sent with the error, e.g. `Retry-After` with a 429. */
    readonly headers: Readonly<Record<string, string>> = {},
  ) {
    super(message);
  }
}

export const VALIDATION_STATUS = 422;

export const validationError = (fields: readonly FieldError[]) =>
  new ApiError(VALIDATION_STATUS, "Invalid input.", "invalid", fields);
export const notFound = () => new ApiError(404, "Not found.", "not_found");
export const conflict = (message: string, code = "conflict") => new ApiError(409, message, code);
export const unauthorized = (message: string, code: string) => new ApiError(401, message, code);
export const forbidden = () =>
  new ApiError(403, "You do not have permission to perform this action.", "permission_denied");

export function renderError(c: Context, error: ApiError, format: ErrorFormat): Response {
  for (const [name, value] of Object.entries(error.headers)) c.header(name, value);
  if (format === "problem") {
    return c.body(
      JSON.stringify({
        type: `https://spectarum.shamlo.dev/demo-api/errors/${error.code}`,
        title: error.message,
        status: error.status,
        ...(error.fields.length > 0 && {
          errors: error.fields.map((field) => ({
            pointer: `/${field.path.join("/")}`,
            code: field.code,
            detail: field.message,
          })),
        }),
      }),
      error.status,
      { "content-type": "application/problem+json" },
    );
  }

  if (error.fields.length > 0) {
    return c.json(toDrfTree(error.fields), error.status);
  }
  return c.json({ detail: error.message, code: error.code }, error.status);
}

/** Builds DRF's nested error shape: `{ items: [{}, { quantity: ["..."] }] }`. */
function toDrfTree(fields: readonly FieldError[]): Record<string, unknown> {
  const root: Record<string, unknown> = {};
  for (const field of fields) {
    let node: Record<string | number, unknown> | unknown[] = root;
    field.path.forEach((segment, index) => {
      const isLast = index === field.path.length - 1;
      const container = node as Record<string | number, unknown>;
      if (isLast) {
        const existing = container[segment];
        container[segment] = Array.isArray(existing)
          ? [...existing, field.message]
          : [field.message];
        return;
      }
      const nextIsIndex = typeof field.path[index + 1] === "number";
      container[segment] ??= nextIsIndex ? [] : {};
      if (Array.isArray(container[segment])) {
        const list = container[segment] as unknown[];
        const nextIndex = field.path[index + 1] as number;
        for (let i = list.length; i <= nextIndex; i++) list.push({});
      }
      node = container[segment] as Record<string | number, unknown>;
    });
  }
  return root;
}
