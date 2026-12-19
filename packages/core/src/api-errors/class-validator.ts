import { isPlainObject } from "../http/case.js";
import { fieldIssue } from "./classify.js";
import type { ErrorAdapter, FieldErrorKind, FieldIssue, ParsedError } from "./types.js";

/** class-validator's default English messages, as the codes `fieldIssue` turns into kinds. */
const WORDING: readonly (readonly [RegExp, string])[] = [
  // `@MinLength(1)` on "" is how most of these APIs reject a blank string.
  [/must be longer than or equal to 1 characters?\b/i, "blank"],
  [/should not be empty\b|must not be blank\b|must not be empty\b/i, "blank"],
  [/must be shorter than or equal to \d+ characters?\b/i, "max_length"],
  [/must be longer than or equal to \d+ characters?\b/i, "min_length"],
  [/must not be greater than\b|must not be more than\b/i, "max_value"],
  [/must not be less than\b/i, "min_value"],
  [/must be one of the following values\b/i, "invalid_choice"],
  [/should not be (null or )?undefined\b|\bis required\b/i, "required"],
  [
    /must be an? (string|number|integer|boolean|array|object)\b|must be a number conforming/i,
    "invalid_type",
  ],
  [
    /must be an? (email|url|uuid|date|ISO ?8601|valid|latitude|longitude)|must match .* regular expression/i,
    "invalid_format",
  ],
];

/** Kinds that a missing field reports instead of "required": every rule fails on `undefined`. */
const MISSING_AS: ReadonlySet<FieldErrorKind> = new Set([
  "invalid_type",
  "invalid_format",
  "invalid_choice",
]);

/** Keys other shapes keep field errors under, beside a `message`. */
const FIELD_LISTS = ["errors", "violations", "invalid-params", "invalidParams", "details"];

/**
 * NestJS's `ValidationPipe` with class-validator: `{ statusCode, error, message: ["name must be
 * shorter than or equal to 100 characters", …] }`, or `{ message: "…" }` for other errors.
 *
 * Each message starts with its property's path (`address.city must …`); `each value in tags
 * must …` and `All tags's elements must …` name the array. class-validator never says
 * "required": a missing field fails its type, format or choice rule, so such an error also
 * counts as "required" on that field.
 */
export const classValidatorErrors: ErrorAdapter = {
  name: "class-validator",
  parse({ body }): ParsedError | undefined {
    if (!isPlainObject(body)) return undefined;
    const { message, error } = body;
    const code = typeof error === "string" ? error : undefined;
    if (typeof message === "string") {
      if (typeof body.statusCode !== "number") return undefined;
      // Field errors beside the message are another shape's (Laravel, hand-rolled filters): leave
      // the body to the adapter that reads them.
      if (FIELD_LISTS.some((key) => body[key] !== undefined)) return undefined;
      return { message, ...(code !== undefined && { code }), fields: [] };
    }
    if (!Array.isArray(message) || !message.every((item) => typeof item === "string")) {
      return undefined;
    }
    const fields: FieldIssue[] = [];
    const missing = new Set<string>();
    for (const text of message as string[]) {
      const path = pathOf(text);
      const wording = WORDING.find(([pattern]) => pattern.test(text))?.[1];
      // The wording stands in for a code; the issue carries none, as the backend sent none.
      const { code: _wording, ...issue } = fieldIssue(path, text, wording);
      fields.push(issue);
      if (MISSING_AS.has(issue.kind)) missing.add(path);
    }
    for (const path of missing) {
      if (fields.some((issue) => issue.path === path && issue.kind === "required")) continue;
      fields.push({ path, message: `${path} is missing or not valid`, kind: "required" });
    }
    return { ...(code !== undefined && { code }), fields };
  },
};

/** The property a class-validator message is about. */
function pathOf(text: string): string {
  const each = /^each value in (?:nested property )?(\S+)/i.exec(text)?.[1];
  if (each) return each;
  const all = /^All (\S+?)'s elements/i.exec(text)?.[1];
  if (all) return all;
  const property = /^property (\S+) should not exist/i.exec(text)?.[1];
  if (property) return property;
  return text.split(" ")[0] ?? "";
}
