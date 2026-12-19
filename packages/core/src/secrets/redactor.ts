import { isSecret, REDACTED, type Secret } from "./secret.js";

/**
 * Words that make a header or field name sensitive wherever they appear in it, alone or as two
 * words run together (`api` + `key`). `password` covers `new_password`, `currentPassword` and
 * `password_confirmation`; `token` covers `x-auth-token`; `refresh` covers the `refresh` token
 * a JWT login returns beside `access` (which is masked as the token in use).
 */
const SENSITIVE_WORDS = new Set([
  "authorization",
  "cookie",
  "password",
  "passwd",
  "passphrase",
  "passcode",
  "pwd",
  "secret",
  "token",
  "refresh",
  "jwt",
  "bearer",
  "otp",
  "pin",
  "credential",
  "credentials",
  "apikey",
  "accesskey",
  "privatekey",
  "sessionid",
  "signature",
]);

/**
 * Whether the value of a header or field with this name is always masked, whatever it holds.
 * The name is read as words (`camelCase`, `snake_case`, `kebab-case`, `UPPER-CASE`), so
 * `currentPassword`, `new_password`, `X-API-KEY` and `x-auth-token` are sensitive, and
 * `tokenizer` or `footprint` are not.
 */
export function isSensitiveKey(name: string): boolean {
  const words = wordsOf(name);
  return words.some(
    (word, index) =>
      SENSITIVE_WORDS.has(word) || (index > 0 && SENSITIVE_WORDS.has(`${words[index - 1]}${word}`)),
  );
}

function wordsOf(name: string): string[] {
  return name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

/** Values shorter than this are not masked by content: masking "1" or "ok" would destroy logs. */
const MIN_SECRET_LENGTH = 4;

/**
 * Masks known secret values wherever they appear: in free text (log lines, cURL
 * commands, error messages) and in structured data (headers, bodies), including
 * common encodings of the value (URL-encoded, base64 as used by Basic auth).
 */
export class Redactor {
  readonly #needles = new Set<string>();
  readonly #keys: (string | RegExp)[] = [];
  readonly #patterns: RegExp[] = [];
  #sorted: string[] | undefined;

  /**
   * More names whose values are always masked, beyond `isSensitiveKey`'s: a string is a word of
   * the name (`"iban"` covers `customerIban`), a pattern is tested against the whole name.
   */
  addKeys(keys: readonly (string | RegExp)[]): this {
    this.#keys.push(...keys);
    return this;
  }

  /** Text masked wherever it appears, whatever it belongs to: an SSN, an IBAN, a card number. */
  addPatterns(patterns: readonly RegExp[]): this {
    for (const pattern of patterns) {
      this.#patterns.push(new RegExp(pattern.source, `${pattern.flags.replace(/[gy]/g, "")}g`));
    }
    return this;
  }

  /** Whether a field or header with this name is masked: `isSensitiveKey`, or a key added here. */
  isSensitive(name: string): boolean {
    if (isSensitiveKey(name)) return true;
    if (this.#keys.length === 0) return false;
    const words = wordsOf(name);
    return this.#keys.some((key) =>
      typeof key === "string"
        ? words.includes(key.toLowerCase()) || words.join("") === key.toLowerCase()
        : [name, name.toLowerCase()].some((form) =>
            new RegExp(key.source, key.flags.replace(/[gy]/g, "")).test(form),
          ),
    );
  }

  /** Registers a secret (or raw string) to be masked. Returns `this` for chaining. */
  add(secret: Secret | string): this {
    const raw = isSecret(secret) ? secret.reveal() : secret;
    if (raw.length < MIN_SECRET_LENGTH) return this;
    for (const variant of encodings(raw)) this.#needles.add(variant);
    this.#sorted = undefined;
    return this;
  }

  /** How many values it masks, counting each encoding of a secret. */
  get size(): number {
    return this.#needles.size;
  }

  /** Replaces every registered secret value in `text` with `[redacted]`. */
  redact(text: string): string {
    if (text.length === 0) return text;
    let result = text;
    for (const pattern of this.#patterns) result = result.replace(pattern, REDACTED);
    if (this.#needles.size === 0) return result;
    // Longest first, so a secret that contains another is masked whole. Sorted once per change.
    this.#sorted ??= [...this.#needles].sort((a, b) => b.length - a.length);
    for (const needle of this.#sorted) result = result.split(needle).join(REDACTED);
    return result;
  }

  /**
   * Masks a serialized body, such as a request's JSON. JSON is masked as `redactDeep` masks it,
   * by key as well as by value, so `{"new_password":"…"}` is masked even when the value is not a
   * registered secret. Only those values change: the rest of the text is kept as it was sent, so
   * a number too large for a JavaScript number (`{"id":12345678901234567891}`) reads as the
   * server sent it. A form-encoded
   * body (`grant_type=password&password=…`) is masked by field name too. Other text is masked as
   * `redact` masks it.
   */
  redactBody(text: string): string {
    if (FORM_ENCODED.test(text)) {
      return this.redact(
        text.replace(/(^|&)([^=&]+)=([^&]*)/g, (field, separator: string, name: string) =>
          this.isSensitive(decodeName(name)) ? `${separator}${name}=${REDACTED}` : field,
        ),
      );
    }
    if (/^\s*[[{]/.test(text) && isJson(text)) {
      return this.redact(maskSensitiveValues(text, (key) => this.isSensitive(key)));
    }
    return this.redact(text);
  }

  /**
   * Deep-copies `value`, masking registered secrets in strings, `Secret` instances,
   * and the values of sensitive keys (`authorization`, `new_password`, `x-auth-token`, …; see
   * `isSensitiveKey`).
   */
  redactDeep<T>(value: T): T {
    return this.#walk(value, new WeakMap()) as T;
  }

  #walk(value: unknown, seen: WeakMap<object, unknown>): unknown {
    if (typeof value === "string") return this.redact(value);
    if (isSecret(value)) return REDACTED;
    if (value === null || typeof value !== "object") return value;
    if (seen.has(value)) return seen.get(value);

    if (Array.isArray(value)) {
      const copy: unknown[] = [];
      seen.set(value, copy);
      for (const item of value) copy.push(this.#walk(item, seen));
      return copy;
    }

    if (!isPlainObject(value)) return value;
    const copy: Record<string, unknown> = {};
    seen.set(value, copy);
    for (const [key, item] of Object.entries(value)) {
      // Only what can hold a secret is masked: a string, a number (a PIN), an object. A flag or
      // an empty value stays readable (`otp_enabled: false`), and a list is read item by item:
      // a password is never a list, but its validation errors are (`{"password": ["Too short."]}`).
      copy[key] =
        this.isSensitive(key) && item != null && typeof item !== "boolean" && !Array.isArray(item)
          ? REDACTED
          : this.#walk(item, seen);
    }
    return copy;
  }
}

function isJson(text: string): boolean {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

/**
 * Replaces, in valid JSON text, the values that `redactDeep` masks by key (a string, a number or
 * an object under a sensitive key) with `"[redacted]"`, and keeps every other character. A list
 * under a sensitive key is read item by item, as `redactDeep` reads it.
 */
function maskSensitiveValues(text: string, sensitive: (key: string) => boolean): string {
  const masked: Array<[start: number, end: number]> = [];
  let at = 0;
  const space = () => {
    while (/\s/.test(text.charAt(at))) at++;
  };
  const string = () => {
    at++;
    while (text[at] !== '"') at += text[at] === "\\" ? 2 : 1;
    at++;
  };
  const value = (): void => {
    space();
    const open = text[at];
    if (open === '"') {
      string();
      return;
    }
    if (open !== "{" && open !== "[") {
      while (at < text.length && !/[\s,\]}]/.test(text.charAt(at))) at++;
      return;
    }
    const close = open === "{" ? "}" : "]";
    at++;
    space();
    while (text[at] !== close) {
      if (open === "{") {
        const keyStart = at;
        string();
        const key = JSON.parse(text.slice(keyStart, at)) as string;
        space();
        at++; // :
        space();
        const start = at;
        const masks = sensitive(key) && !"[tfn".includes(text.charAt(at));
        const inner = masked.length;
        value();
        if (masks) masked.splice(inner, Infinity, [start, at]);
      } else {
        value();
      }
      space();
      if (text[at] === ",") at++;
      space();
    }
    at++;
  };
  value();

  let result = "";
  let from = 0;
  for (const [start, end] of masked) {
    result += `${text.slice(from, start)}${JSON.stringify(REDACTED)}`;
    from = end;
  }
  return result + text.slice(from);
}

/** `name=value&name=value`, as an HTML form or an OAuth token request sends it. */
const FORM_ENCODED = /^[^\s=&{["]+=[^\s&]*(?:&[^\s=&]+=[^\s&]*)*$/;

function decodeName(name: string): string {
  try {
    return decodeURIComponent(name.replaceAll("+", " "));
  } catch {
    return name;
  }
}

function encodings(raw: string): string[] {
  // As written, in a URL, and inside a JSON string (`"` and `\` escaped).
  const variants = new Set([raw, encodeURIComponent(raw), JSON.stringify(raw).slice(1, -1)]);
  const base64 = toBase64(raw);
  if (base64) variants.add(base64);
  return [...variants].filter((variant) => variant.length >= MIN_SECRET_LENGTH);
}

function toBase64(raw: string): string | undefined {
  try {
    const bytes = new TextEncoder().encode(raw);
    return btoa(String.fromCharCode(...bytes));
  } catch {
    return undefined;
  }
}

function isPlainObject(value: object): value is Record<string, unknown> {
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}
