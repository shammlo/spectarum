/** A form could not be filled, submitted or checked as its spec says. */
export class FormError extends Error {
  /** Always `"FormError"`. */
  override readonly name: string = "FormError";
}

/** An invalid value was accepted: a sign of success showed after submitting it. */
export class FormAcceptedError extends FormError {
  /** Always `"FormAcceptedError"`. */
  override readonly name: string = "FormAcceptedError";
}

/**
 * The spec or the suite asks for something `@spectarum/appium` does not do on a mobile app, such
 * as a `url` success or the accessibility case. The message names the option.
 */
export class UnsupportedError extends FormError {
  /** Always `"UnsupportedError"`. */
  override readonly name: string = "UnsupportedError";
}

/**
 * A picker would not take a value: a day it shows disabled, a month or year beyond its range.
 * Internal: a case for a field's `min` or `max` counts it as the rule enforced.
 */
export class PickerRefusedError extends FormError {
  override readonly name: string = "PickerRefusedError";
  constructor(
    /** The field whose picker refused. */
    readonly field: string,
    /** What the picker would not do. */
    readonly reason: string,
  ) {
    super(`${field}: ${reason}`);
  }
}

/**
 * A text field is still empty after text was typed into it. Internal: a case whose value the
 * field may keep out as it is typed counts it as the rule enforced.
 */
export class NotTypedError extends FormError {
  override readonly name: string = "NotTypedError";
  constructor(
    /** The field that stayed empty. */
    readonly field: string,
  ) {
    super(`${field}: the field is still empty after text was typed into it.`);
  }
}

/** A value as it reads in a message. */
export function show(value: unknown): string {
  if (value instanceof RegExp) return String(value);
  if (Array.isArray(value)) return `[${value.map(show).join(", ")}]`;
  if (typeof value === "string" && value.length > 60)
    return `${JSON.stringify(value.slice(0, 40))}… (${value.length} characters)`;
  return typeof value === "object" && value !== null
    ? JSON.stringify(value, (_, v) => (v instanceof RegExp ? String(v) : v))
    : JSON.stringify(value);
}

/** The first line of an error's message, for a one-line reason. */
export function firstLine(error: unknown): string {
  return (
    String((error as Error)?.message ?? error)
      .split("\n")
      .find((line) => line.trim() !== "") ?? ""
  );
}

export function sleep(ms: number): Promise<void> {
  return new Promise((done) => setTimeout(done, ms));
}
