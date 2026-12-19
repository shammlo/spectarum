/**
 * What went wrong with one field, normalized across backends, so a negative test can
 * say "name is required" once and run against Django, Laravel, Spring or Express.
 */
export type FieldErrorKind =
  | "required"
  | "blank"
  | "null"
  | "too_long"
  | "too_short"
  | "too_large"
  | "too_small"
  | "invalid_choice"
  | "invalid_type"
  | "invalid_format"
  | "duplicate"
  | "unknown_reference"
  /** Recognized as an error, but not as one of the kinds above. */
  | "invalid";

/** What kind of failure the whole response represents. */
export type ErrorCategory =
  | "validation"
  | "unauthenticated"
  | "forbidden"
  | "not_found"
  | "conflict"
  | "rate_limited"
  | "client"
  | "server";

/** One field's error, read from an error response. */
export interface FieldIssue {
  /** Dotted path to the field: `name`, `items.0.quantity`. Empty for errors about the whole body. */
  readonly path: string;
  /** The API's own message for it. */
  readonly message: string;
  /** What kind of error it is: `required`, `too_long`, `duplicate`…, read from the code or the message. */
  readonly kind: FieldErrorKind;
  /** The backend's own code, when it sends one (`max_length`, `unique`, …). */
  readonly code?: string;
  /** The limit named in the message, e.g. 255 in "no more than 255 characters". */
  readonly limit?: number;
}

/** An error response, normalized. */
export interface ApiErrorReport {
  /** The response's status. */
  readonly status: number;
  /** What kind of failure the status means: `validation`, `not_found`, `server`… */
  readonly category: ErrorCategory;
  /** Top-level message (`detail`, `title`, `message`…), if any. */
  readonly message?: string;
  /** Top-level machine-readable code, if any. */
  readonly code?: string;
  /** The errors on fields, in the order the API listed them. */
  readonly fields: readonly FieldIssue[];
  /** Name of the adapter that understood the body (`none` when none did). */
  readonly adapter: string;
}

/** What an error adapter reads: the response's status, headers and body. */
export interface ErrorResponse {
  /** The response's status. */
  readonly status: number;
  /** The response's headers. */
  readonly headers: Readonly<Record<string, string>>;
  /** Parsed body, as the server sent it. */
  readonly body: unknown;
}

/**
 * Reads one backend's error format. Return `undefined` when the body is not in this
 * format, so adapters can be chained.
 */
export interface ErrorAdapter {
  /** Names the adapter in reports: `"drf"`. */
  readonly name: string;
  /** Reads the response, or returns `undefined` when its body is not in this format. */
  parse(response: ErrorResponse): ParsedError | undefined;
}

/** What an adapter extracts from a body it understands. */
export interface ParsedError {
  /** The body's top-level message, if any. */
  readonly message?: string;
  /** The body's top-level code, if any. */
  readonly code?: string;
  /** The errors on fields. */
  readonly fields: readonly FieldIssue[];
  /** Set by `chainErrors` to the adapter that matched. */
  readonly adapter?: string;
}
