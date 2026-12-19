/** What a masked value shows as: `[redacted]`. */
export const REDACTED = "[redacted]";

const INSPECT = Symbol.for("nodejs.util.inspect.custom");

/**
 * A sensitive string (password, token, API key) that refuses to be printed.
 *
 * `String(secret)`, template literals, `JSON.stringify` and `console.log` all show
 * `[redacted]`; only an explicit `reveal()` returns the value. This makes it hard
 * for a credential to end up in a log, report, trace or error message by accident.
 */
export class Secret {
  readonly #value: string;

  constructor(
    value: string,
    /** Where the value came from (e.g. the env var name); safe to print. */
    readonly label?: string,
  ) {
    if (typeof value !== "string") {
      throw new TypeError("Secret value must be a string.");
    }
    this.#value = value;
  }

  /** Returns the raw value. Call only at the point where it is sent over the wire. */
  reveal(): string {
    return this.#value;
  }

  /** Always `[redacted]`. */
  toString(): string {
    return REDACTED;
  }

  /** Always `[redacted]`, so `JSON.stringify` never shows the value. */
  toJSON(): string {
    return REDACTED;
  }

  /** How `console.log` shows it: `Secret(label)`, never the value. */
  [INSPECT](): string {
    return this.label ? `Secret(${this.label})` : `Secret(${REDACTED})`;
  }
}

export function isSecret(value: unknown): value is Secret {
  return value instanceof Secret;
}

/** Returns the raw string for a `Secret`, or the value itself for plain strings. */
export function reveal(value: string | Secret): string {
  return isSecret(value) ? value.reveal() : value;
}
