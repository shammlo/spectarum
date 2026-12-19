import type { ApiErrorReport } from "../api-errors/types.js";
import { type KeyCase, transformKeys } from "./case.js";
import type { SentFormField } from "./form.js";
import type { HttpMethod, TransportResponse } from "./transport.js";

/**
 * Where the payload lives inside a successful response: a key, e.g. `"data"` for
 * `{ data: {...}, meta: {...} }`; a dotted path, e.g. `"data.data"` for records wrapped twice; or
 * a function for anything more involved.
 */
export type Unwrap = string | ((body: unknown) => unknown);

/** How a platform's successful bodies are unwrapped and re-keyed: `{ unwrap: "data", keys: "camel" }`. */
export interface ResponseOptions {
  /**
   * Applied to 2xx responses whose body has that key or path. Error bodies are never unwrapped.
   */
  readonly unwrap?: Unwrap;
  /** Rewrites keys of the parsed body (`raw` stays as received). Defaults to `"preserve"`. */
  readonly keys?: KeyCase;
}

/** A request as it was sent, with secrets masked: safe to log or attach to a report. */
export interface SentRequest {
  /** The request's method. */
  readonly method: HttpMethod;
  /** The full URL, query included. */
  readonly url: string;
  /** Lowercase names; sensitive values masked. */
  readonly headers: Readonly<Record<string, string>>;
  /**
   * Serialized body with secrets masked. For a multipart body, a summary:
   * `multipart: name="Lamp", image=@photo.png (image/png, 67 bytes)`.
   */
  readonly body?: string;
  /** The fields of a multipart body, text values masked. */
  readonly form?: readonly SentFormField[];
}

/** A response, whatever its status: the body as tests read it, the body as received, and the request that got it. */
export interface HttpResponse<T = unknown> {
  /** The request as sent, with secrets already masked (safe to log or attach to reports). */
  readonly request: SentRequest;
  /** The response's status. */
  readonly status: number;
  /** True for 2xx. */
  readonly ok: boolean;
  /** The response's headers, with lowercase names. */
  readonly headers: Readonly<Record<string, string>>;
  /** Parsed, key-transformed and (for 2xx) unwrapped body. */
  readonly body: T;
  /** Parsed body exactly as the server sent it (JSON, text, or `null` when empty). */
  readonly raw: unknown;
  /**
   * The body as received, byte for byte: for a download (a PDF, an image, a CSV export) that
   * `body` and `raw`, read as text, would corrupt. Empty for no content.
   */
  readonly bytes: Uint8Array;
  /** For 4xx/5xx: the error, normalized by the client's error adapter. */
  readonly error: ApiErrorReport | undefined;
  /** Round trip in milliseconds, including auth retries. */
  readonly durationMs: number;
  /** The last request alone, in milliseconds: no sign-in, no earlier tries. What budgets judge. */
  readonly responseMs: number;
}

/** JSON when the content type says so (or the text looks like JSON), text otherwise, `null` when empty. */
export function parseBody(response: TransportResponse): unknown {
  const text = response.body;
  if (text === "") return null;
  const type = response.headers["content-type"] ?? "";
  const declaredJson = /[/+]json\b/i.test(type);
  if (declaredJson || (!type && /^\s*[[{]/.test(text))) {
    try {
      return JSON.parse(text);
    } catch (error) {
      if (declaredJson) {
        throw new SyntaxError(`Response declared ${type} but the body is not valid JSON.`, {
          cause: error,
        });
      }
    }
  }
  return text;
}

export function shapeBody(raw: unknown, status: number, options: ResponseOptions): unknown {
  let body = raw;
  if (status >= 200 && status < 300 && options.unwrap !== undefined) {
    body = applyUnwrap(raw, options.unwrap);
  }
  return transformKeys(body, options.keys ?? "preserve");
}

function applyUnwrap(raw: unknown, unwrap: Unwrap): unknown {
  if (typeof unwrap === "function") return unwrap(raw);
  // A key that itself holds a dot wins over the path it would spell.
  if (isRecord(raw) && unwrap in raw) return raw[unwrap];
  if (!unwrap.includes(".")) return raw;
  let at: unknown = raw;
  for (const key of unwrap.split(".")) {
    if (!isRecord(at) || !(key in at)) return raw;
    at = at[key];
  }
  return at;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
