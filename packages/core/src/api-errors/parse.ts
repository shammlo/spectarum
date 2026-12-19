import { drfErrors, genericErrors, problemErrors } from "./adapters.js";
import { classValidatorErrors } from "./class-validator.js";
import { categoryFor } from "./classify.js";
import type { ApiErrorReport, ErrorAdapter, ErrorResponse } from "./types.js";

/**
 * Tries problem+json, then NestJS/class-validator (`message` as a list of strings), then the
 * generic shapes (which need a `message`, `error` or `errors` key), then DRF field trees. Platforms with a known format
 * should name it (`errors: errorAdapters.drf`) so an odd body is never misread.
 */
export const autoErrors: ErrorAdapter = chainErrors(
  problemErrors,
  classValidatorErrors,
  genericErrors,
  drfErrors,
);

/** Combines adapters: the first one that understands the body wins. */
export function chainErrors(...adapters: readonly ErrorAdapter[]): ErrorAdapter {
  return {
    name: adapters.map((adapter) => adapter.name).join("|"),
    parse(response) {
      for (const adapter of adapters) {
        const parsed = adapter.parse(response);
        if (parsed) return { ...parsed, adapter: parsed.adapter ?? adapter.name };
      }
      return undefined;
    },
  };
}

/** The built-in error adapters, for a platform's `errors`: `auto` (the default), `drf`, `classValidator`, `problem` and `generic`. */
export const errorAdapters = {
  auto: autoErrors,
  drf: drfErrors,
  classValidator: classValidatorErrors,
  problem: problemErrors,
  generic: genericErrors,
} as const;

/**
 * Normalizes an error response. Returns `undefined` for 2xx/3xx. Bodies that no adapter
 * understands still produce a report (category from the status, no fields).
 */
export function parseApiError(
  response: ErrorResponse,
  adapter: ErrorAdapter = autoErrors,
): ApiErrorReport | undefined {
  if (response.status < 400) return undefined;
  const parsed = adapter.parse(response);
  const fields = parsed?.fields ?? [];
  return {
    status: response.status,
    category: categoryFor(response.status, fields.length > 0),
    ...(parsed?.message !== undefined && { message: parsed.message }),
    ...(parsed?.code !== undefined && { code: parsed.code }),
    fields,
    adapter: parsed ? (parsed.adapter ?? adapter.name) : "none",
  };
}

/** Finds the issues for a field path, optionally of one kind. */
export function fieldIssues(
  report: ApiErrorReport | undefined,
  path: string,
  kind?: ApiErrorReport["fields"][number]["kind"],
): ApiErrorReport["fields"] {
  const wanted = pathKey(path);
  return (report?.fields ?? []).filter(
    (issue) => pathKey(issue.path) === wanted && (kind === undefined || issue.kind === kind),
  );
}

/** `categoryId`, `category_id` and `category-id` name the same field, whatever the backend's casing. */
function pathKey(path: string): string {
  return path.replace(/[_-]/g, "").toLowerCase();
}
