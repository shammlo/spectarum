import type { StandardSchemaV1 } from "./standard-schema.js";

/** An operation answered slower than its `maxDurationMs`. */
export class SlowResponseError extends Error {
  /** Always `"SlowResponseError"`. */
  override readonly name = "SlowResponseError";
  constructor(
    /** What answered: `GET /api/v1/products/7`. */
    readonly target: string,
    /** How long it took, in milliseconds. */
    readonly responseMs: number,
    /** How long it was allowed, in milliseconds. */
    readonly maxDurationMs: number,
  ) {
    super(`${target} took ${responseMs} ms, more than its budget of ${maxDurationMs} ms.`);
  }
}

/**
 * A response body did not match the resource's schema. When a field is missing, the message lists
 * the keys the object does have and points at a likely match in another casing:
 *
 * ```
 * GET /api/v1/products/7 does not match its schema:
 *   - categoryId: Invalid input: expected number, received undefined
 *     (has: id, name, category_id; did you mean "category_id"?)
 * ```
 */
export class SchemaValidationError extends Error {
  /** Always `"SchemaValidationError"`. */
  override readonly name = "SchemaValidationError";
  constructor(
    /** What answered: `GET /api/v1/products/7`. */
    readonly target: string,
    /** Every mismatch the schema found. */
    readonly issues: readonly StandardSchemaV1.Issue[],
    /** The body that failed, to say which keys it has. */
    value?: unknown,
  ) {
    const lines = issues
      .slice(0, 20)
      .map((issue) => `  - ${formatPath(issue.path)}: ${issue.message}${hint(issue, value)}`);
    const more = issues.length > 20 ? `\n  …and ${issues.length - 20} more` : "";
    super(`${target} does not match its schema:\n${lines.join("\n")}${more}`);
  }
}

function formatPath(path: StandardSchemaV1.Issue["path"]): string {
  if (!path || path.length === 0) return "(root)";
  return keysOf(path).map(String).join(".");
}

function keysOf(path: NonNullable<StandardSchemaV1.Issue["path"]>): PropertyKey[] {
  return path.map((segment) => (typeof segment === "object" ? segment.key : segment));
}

/** For a missing field: the keys its object has, and the one it probably is. */
function hint(issue: StandardSchemaV1.Issue, value: unknown): string {
  if (!issue.path || issue.path.length === 0 || value === undefined) return "";
  const keys = keysOf(issue.path);
  const field = keys.at(-1);
  if (typeof field !== "string") return "";
  let parent: unknown = value;
  for (const key of keys.slice(0, -1)) {
    if (typeof parent !== "object" || parent === null) return "";
    parent = (parent as Record<PropertyKey, unknown>)[key];
  }
  if (typeof parent !== "object" || parent === null || Array.isArray(parent)) return "";
  if (Object.hasOwn(parent, field)) return "";
  const present = Object.keys(parent);
  const shown = present.length > 12 ? `${present.slice(0, 12).join(", ")}, …` : present.join(", ");
  const match = present.find((key) => normalize(key) === normalize(field));
  const guess = match ? `; did you mean "${match}"?` : "";
  return `\n    (has: ${shown || "no keys"}${guess})`;
}

/** `categoryId`, `category_id` and `Category-ID` all become `categoryid`. */
function normalize(key: string): string {
  return key.toLowerCase().replace(/[-_\s]/g, "");
}
