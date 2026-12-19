import type { ResponseHeaders } from "./options.js";

/** A successful response without the headers its operation says it has. */
export class ResponseHeaderError extends Error {
  /** Always `"ResponseHeaderError"`. */
  override readonly name = "ResponseHeaderError";
  constructor(
    /** What answered: `POST /api/v1/products`. */
    readonly target: string,
    /** Each header that was missing or wrong. */
    readonly problems: readonly string[],
  ) {
    super(
      `${target} answered without the headers it must have:\n${problems.map((p) => `  - ${p}`).join("\n")}`,
    );
  }
}

/** What is wrong with `headers` (lowercase names) for `expected`; empty when nothing is. */
export function headerProblems(
  headers: Readonly<Record<string, string>>,
  expected: ResponseHeaders,
): string[] {
  const problems: string[] = [];
  for (const [name, rule] of Object.entries(expected)) {
    const key = name.toLowerCase();
    const value = headers[key];
    if (rule === false) {
      if (value !== undefined) problems.push(`${key} must be absent, got ${JSON.stringify(value)}`);
      continue;
    }
    if (value === undefined) {
      problems.push(`${key} is missing`);
      continue;
    }
    const ok =
      rule === true ||
      (typeof rule === "string" && value === rule) ||
      (rule instanceof RegExp &&
        new RegExp(rule.source, rule.flags.replace(/[gy]/g, "")).test(value)) ||
      (typeof rule === "function" && rule(value));
    if (!ok) {
      const wanted = typeof rule === "function" ? "what its check accepts" : String(rule);
      problems.push(`${key} is ${JSON.stringify(value)}, expected ${wanted}`);
    }
  }
  return problems;
}

/** Why a `responseHeaders` option is not one, or `undefined`. */
export function responseHeadersProblem(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return "responseHeaders must be { name: value, pattern, true, false or a function }";
  }
  for (const [name, rule] of Object.entries(value)) {
    if (!/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(name)) {
      return `responseHeaders: "${name}" is not a header name`;
    }
    const kinds = ["string", "boolean", "function"];
    if (!kinds.includes(typeof rule) && !(rule instanceof RegExp)) {
      return `responseHeaders.${name} must be a value, a pattern, true, false or a function`;
    }
  }
  return undefined;
}
