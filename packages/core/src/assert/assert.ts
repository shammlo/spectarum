import { fieldIssues } from "../api-errors/parse.js";
import type { FieldErrorKind } from "../api-errors/types.js";
import type { HttpResponse } from "../http/response.js";
import { Redactor } from "../secrets/redactor.js";
import { type CompareOptions, compare, type Leniency } from "./compare.js";
import { SpectarumAssertionError } from "./error.js";
import { show, statusLine } from "./format.js";

/** More that `fieldError` checks besides the field and its kind. */
export interface FieldErrorExpectation {
  /** Expected status. Defaults to any 4xx. */
  readonly status?: number | readonly number[];
  /** Expected message, exact or as a pattern. Most suites leave this out and rely on `kind`. */
  readonly message?: string | RegExp;
}

/** The checks on `assert`: each fails the test with a message that reads like a bug report. */
export interface Assertions {
  /** Fails unless `condition` is truthy. */
  ok(condition: unknown, message: string): void;
  /**
   * Deep equality, exact by default; the config's `assert.lenient` or `{ lenient: true }` here
   * lets equivalent representations match (numeric strings, enum case, dates, key casing).
   */
  equal(actual: unknown, expected: unknown, message?: string, options?: CompareOptions): void;
  /** Like `equal`, but extra keys in `actual` are allowed. */
  matches(actual: unknown, expected: unknown, message?: string, options?: CompareOptions): void;
  /** Fails unless the response status is one of `expected`. */
  status(response: HttpResponse, expected: number | readonly number[], message?: string): void;
  /** Like `matches` on the response body, with the request and response in the message. */
  body(response: HttpResponse, expected: unknown, options?: CompareOptions): void;
  /** Fails unless the response reports an error on `path` (of `kind`, when given). */
  fieldError(
    response: HttpResponse,
    path: string,
    kind?: FieldErrorKind,
    expectation?: FieldErrorExpectation,
  ): void;
}

/** `assert` in a test: the checks, and `soft` ones that collect failures until `flush()`. */
export interface Assert extends Assertions {
  /** The same assertions, but failures are collected; `flush()` throws them together. */
  readonly soft: Assertions;
  /** Throws every collected soft failure as one `SpectarumAssertionError`. */
  flush(): void;
}

/** What `createAssert` takes. */
export interface CreateAssertOptions {
  /** Masks secrets in messages; pass the session's redactor. */
  readonly redactor?: Redactor;
  /** How `equal`, `matches` and `body` compare unless a call says otherwise. Defaults to `false`. */
  readonly lenient?: Leniency;
  /** Test title, shown at the top of every failure. */
  readonly title?: string;
}

/** The leniency each assert was made with, for the generated checks that add to it. */
const configured = new WeakMap<Assertions, Leniency | undefined>();

/** The leniency `assert` was made with (`undefined`: exact). */
export function leniencyOf(assert: Assertions): Leniency | undefined {
  return configured.get(assert);
}

/** Runner-neutral assertions with bug-report-style failure messages. */
export function createAssert(options: CreateAssertOptions = {}): Assert {
  const redactor = options.redactor ?? new Redactor();
  const collected: SpectarumAssertionError[] = [];
  const defaults: CompareOptions =
    options.lenient === undefined ? {} : { lenient: options.lenient };

  const build = (onFailure: (error: SpectarumAssertionError) => void): Assertions => {
    const fail = (details: ConstructorParameters<typeof SpectarumAssertionError>[0]) =>
      onFailure(
        new SpectarumAssertionError(
          { ...details, ...(options.title !== undefined && { title: options.title }) },
          redactor,
        ),
      );

    return {
      ok(condition, message) {
        if (!condition) fail({ summary: message });
      },
      equal(actual, expected, message, compareOptions) {
        const mismatches = compare(actual, expected, {
          ...defaults,
          ...compareOptions,
          partial: false,
        });
        if (mismatches.length > 0) {
          fail({ summary: message ?? "Values are not equal:", mismatches });
        }
      },
      matches(actual, expected, message, compareOptions) {
        const mismatches = compare(actual, expected, {
          ...defaults,
          ...compareOptions,
          partial: true,
        });
        if (mismatches.length > 0) {
          fail({ summary: message ?? "Value does not match:", mismatches });
        }
      },
      status(response, expected, message) {
        const allowed = typeof expected === "number" ? [expected] : expected;
        if (allowed.includes(response.status)) return;
        const want = allowed.map(statusLine).join(" or ");
        fail({
          summary: message ?? `Expected ${want}, got ${statusLine(response.status)}.`,
          ...errorNote(response),
          response,
        });
      },
      body(response, expected, compareOptions) {
        const mismatches = compare(response.body, expected, {
          ...defaults,
          ...compareOptions,
          partial: true,
        });
        if (mismatches.length > 0) {
          fail({ summary: "Response body does not match:", mismatches, response });
        }
      },
      fieldError(response, path, kind, expectation = {}) {
        const where = path === "" ? "the request as a whole" : `"${path}"`;
        const what = kind ? `a "${kind}" error on ${where}` : `an error on ${where}`;
        const statuses =
          expectation.status === undefined
            ? undefined
            : typeof expectation.status === "number"
              ? [expectation.status]
              : expectation.status;
        const expectedStatus = statuses ? statuses.map(String).join(" or ") : "4xx";
        const statusOk = statuses
          ? statuses.includes(response.status)
          : response.status >= 400 && response.status < 500;

        if (!statusOk) {
          fail({
            summary: `Expected ${expectedStatus} with ${what}, got ${statusLine(response.status)}.`,
            ...(response.ok && { note: "The API accepted an invalid payload." }),
            ...(!response.ok && errorNote(response)),
            response,
          });
          return;
        }
        const issues = fieldIssues(response.error, path, kind);
        const message = expectation.message;
        const matching =
          message === undefined
            ? issues
            : issues.filter((issue) =>
                typeof message === "string"
                  ? issue.message === message
                  : message.test(issue.message),
              );
        if (matching.length === 0) {
          const reported = describeIssues(response);
          fail({
            summary: `Expected ${what}${message === undefined ? "" : ` with message ${show(message instanceof RegExp ? String(message) : message)}`}, but ${reported ? "the API reported:" : "the API reported no field errors."}`,
            ...(reported && { note: reported }),
            response,
          });
        }
      },
    };
  };

  const strict = build((error) => {
    throw error;
  });
  const soft = build((error) => {
    collected.push(error);
  });

  const assert: Assert = {
    ...strict,
    soft,
    flush() {
      if (collected.length === 0) return;
      const failures = collected.splice(0);
      throw SpectarumAssertionError.combine(failures);
    },
  };
  configured.set(assert, options.lenient);
  configured.set(soft, options.lenient);
  return assert;
}

function describeIssues(response: HttpResponse): string | undefined {
  const fields = response.error?.fields ?? [];
  if (fields.length === 0) return undefined;
  return fields
    .map(
      (issue) =>
        `- ${issue.path === "" ? "(request)" : issue.path}: ${issue.kind} (${show(issue.message)})`,
    )
    .join("\n");
}

function errorNote(response: HttpResponse): { note?: string } {
  const issues = describeIssues(response);
  if (issues) return { note: `The API reported:\n${issues}` };
  if (response.error?.message) return { note: `The API said: ${show(response.error.message)}` };
  return {};
}
