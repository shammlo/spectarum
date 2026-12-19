import type { HttpResponse } from "../http/response.js";
import type { Redactor } from "../secrets/redactor.js";
import type { Mismatch } from "./compare.js";
import { toCurl } from "./curl.js";
import { block, indent, show, statusLine } from "./format.js";

/** What a failed assertion reports. */
export interface AssertionDetails {
  /** One line: what was expected and what happened. */
  readonly summary: string;
  /** Field-level differences, when comparing values. */
  readonly mismatches?: readonly Mismatch[];
  /** The response involved; adds request, response and a cURL repro to the message. */
  readonly response?: HttpResponse;
  /** Extra context, e.g. "The API accepted an invalid payload; the record was cleaned up." */
  readonly note?: string;
  /** Which test, e.g. "Products › create › rejects missing name". */
  readonly title?: string;
}

/**
 * Thrown by Spectarum assertions. Every runner displays it natively; its message reads
 * like a bug report: what was expected, what happened, the request and response, and a
 * cURL command to reproduce it, with secrets masked.
 */
export class SpectarumAssertionError extends Error {
  /** Always `"SpectarumAssertionError"`. */
  override readonly name = "SpectarumAssertionError";
  /** What failed: the summary, differences, and the response involved. */
  readonly details: AssertionDetails;
  /** Every failure, when soft assertions were combined into this error. */
  readonly failures: readonly SpectarumAssertionError[];
  readonly #redactor: Redactor | undefined;

  constructor(
    details: AssertionDetails,
    redactor?: Redactor,
    failures: readonly SpectarumAssertionError[] = [],
  ) {
    super(formatMessage(details, redactor));
    this.details = details;
    this.failures = failures;
    this.#redactor = redactor;
  }

  /** Several soft failures as one error, under a single title. */
  static combine(failures: readonly SpectarumAssertionError[]): SpectarumAssertionError {
    if (failures.length === 1 && failures[0]) return failures[0];
    const title = failures.find((failure) => failure.details.title)?.details.title;
    const summary = `${failures.length} assertions failed:`;
    const error = new SpectarumAssertionError({ summary }, undefined, failures);
    const items = failures.map((failure, index) => {
      const { title: _title, ...untitled } = failure.details;
      const text = formatMessage(untitled, failure.#redactor);
      return `${index + 1}) ${indent(text, 3).trimStart()}`;
    });
    const body = [summary, ...items].join("\n\n");
    error.message = title ? `${title}\n\n${indent(body)}` : body;
    return error;
  }
}

function formatMessage(details: AssertionDetails, redactor: Redactor | undefined): string {
  const sections: string[] = [];
  sections.push(details.title ? `${details.title}\n\n${indent(details.summary)}` : details.summary);

  if (details.mismatches && details.mismatches.length > 0) {
    sections.push(indent(formatMismatches(details.mismatches)));
  }
  if (details.note) sections.push(indent(details.note));

  const response = details.response;
  if (response) {
    const mask = (text: string) => (redactor ? redactor.redact(text) : text);
    const raw = redactor ? redactor.redactDeep(response.raw) : response.raw;
    const lines = [
      `${response.request.method} ${response.request.url}  →  ${statusLine(response.status)}  (${response.durationMs} ms)`,
    ];
    if (response.request.body !== undefined) {
      lines.push(`Request:  ${indent(block(tryParse(response.request.body)), 10).trimStart()}`);
    }
    lines.push(`Response: ${indent(block(raw), 10).trimStart()}`);
    sections.push(indent(mask(lines.join("\n"))));
    sections.push(indent(`Reproduce:\n${mask(toCurl(response.request))}`));
  }
  return sections.join("\n\n");
}

/** `  - price: expected 79, got "80.00"` lines, at most 20. */
export function formatMismatches(mismatches: readonly Mismatch[]): string {
  const lines = mismatches.slice(0, 20).map((m) => {
    const where = m.path === "" ? "value" : m.path;
    if (m.reason === "missing") return `- ${where}: missing (expected ${show(m.expected)})`;
    if (m.expected === undefined) return `- ${where}: unexpected (got ${show(m.actual)})`;
    return `- ${where}: expected ${show(m.expected)}, got ${show(m.actual)}`;
  });
  if (mismatches.length > 20) lines.push(`- …and ${mismatches.length - 20} more`);
  return lines.join("\n");
}

function tryParse(body: string): unknown {
  try {
    return JSON.parse(body);
  } catch {
    return body;
  }
}
