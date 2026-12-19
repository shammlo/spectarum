import type { Redactor } from "@spectarum/core";
import { sentRequest } from "@spectarum/core/internal";
import type { RecordedExchange } from "./transport.js";

/** How much of a body the log shows, unless `requestLog.maxBody` says otherwise. */
export const MAX_BODY = 2000;

/** What `requestLog` in the Spectarum options takes. */
export interface RequestLogOptions {
  /** How many characters of each body to show. Defaults to 2000. */
  readonly maxBody?: number;
  /**
   * Also attach the log as a HAR file (`spectarum: requests.har`), for a HAR viewer or the
   * browser's network panel. Built from the same masked requests: secrets never reach it.
   * Defaults to `false`.
   */
  readonly har?: boolean;
}

/** What is wrong with `requestLog` options, or `undefined`. */
export function requestLogProblem(options: unknown): string | undefined {
  if (options === undefined) return undefined;
  if (typeof options !== "object" || options === null || Array.isArray(options))
    return "requestLog: must be an object such as { maxBody: 5000, har: true }";
  for (const key of Object.keys(options)) {
    if (key !== "maxBody" && key !== "har")
      return `requestLog.${key}: unknown option (expected maxBody or har)`;
  }
  const { maxBody, har } = options as Record<string, unknown>;
  if (
    maxBody !== undefined &&
    !(typeof maxBody === "number" && Number.isInteger(maxBody) && maxBody > 0)
  )
    return "requestLog.maxBody: must be a whole number above 0";
  if (har !== undefined && typeof har !== "boolean") return "requestLog.har: must be true or false";
  return undefined;
}

/**
 * Every request a test sent, with its answer, as text safe to attach to a report: registered
 * secrets are masked wherever they appear, and sensitive headers and fields (`authorization`,
 * `password`, `access_token`…) by name. What traces would show, without the credentials.
 *
 * ```
 * 1. POST http://localhost:4012/api/v1/auth/login → 200 (31 ms)
 *    Headers:  accept: application/json, content-type: application/json
 *    Request:  {"email":"admin@example.test","password":"[redacted]"}
 *    Response: {"access_token":"[redacted]"}
 * ```
 */
export function requestLog(
  exchanges: readonly RecordedExchange[],
  redactor: Redactor,
  maxBody: number = MAX_BODY,
): string {
  return exchanges
    .map((exchange, index) => {
      const sent = sentRequest(exchange.request, redactor);
      const outcome = exchange.response
        ? String(exchange.response.status)
        : `failed: ${redactor.redact(messageOf(exchange.error))}`;
      const lines = [
        `${index + 1}. ${sent.method} ${sent.url} → ${outcome} (${exchange.durationMs} ms)`,
      ];
      const headers = Object.entries(sent.headers).map(([name, value]) => `${name}: ${value}`);
      if (headers.length > 0) lines.push(`   Headers:  ${headers.join(", ")}`);
      if (sent.body !== undefined) lines.push(`   Request:  ${clip(sent.body, maxBody)}`);
      if (exchange.response)
        lines.push(`   Response: ${responseBody(exchange, redactor, maxBody)}`);
      return lines.join("\n");
    })
    .join("\n\n");
}

function responseBody(exchange: RecordedExchange, redactor: Redactor, maxBody: number): string {
  const response = exchange.response;
  if (!response) return "";
  const type = response.headers["content-type"] ?? "";
  const size = response.bytes?.byteLength ?? response.body.length;
  if (size === 0) return "(empty)";
  // A download: its text would be noise.
  if (type !== "" && !/json|text|xml|html|javascript|x-www-form-urlencoded/i.test(type)) {
    return `[${size} bytes, ${type}]`;
  }
  return clip(redactor.redactBody(response.body), maxBody);
}

function clip(text: string, maxBody: number): string {
  const flat = text.replace(/\s*\n\s*/g, " ");
  return flat.length > maxBody ? `${flat.slice(0, maxBody)}… (${flat.length} characters)` : flat;
}

function cut(text: string, maxBody: number): string {
  return text.length > maxBody ? `${text.slice(0, maxBody)}… (${text.length} characters)` : text;
}

/**
 * The same requests as a HAR 1.2 log, masked exactly as `requestLog` masks them: URLs, headers
 * and bodies come from `sentRequest` and the redactor, cookies are left out, and bodies are cut
 * at `maxBody` characters. Request times are relative: HAR's `startedDateTime` is when the
 * log was made, minus the time the requests took.
 */
export function requestHar(
  exchanges: readonly RecordedExchange[],
  redactor: Redactor,
  maxBody: number = MAX_BODY,
  now: Date = new Date(),
): string {
  const total = exchanges.reduce((sum, exchange) => sum + exchange.durationMs, 0);
  let started = now.getTime() - total;
  const entries = exchanges.map((exchange) => {
    const sent = sentRequest(exchange.request, redactor);
    const pairs = (record: Readonly<Record<string, string>>) =>
      Object.entries(record).map(([name, value]) => ({ name, value }));
    const url = safeUrl(sent.url);
    const response = exchange.response;
    const type = response?.headers["content-type"] ?? "";
    const entry = {
      startedDateTime: new Date(started).toISOString(),
      time: exchange.durationMs,
      request: {
        method: sent.method,
        url: sent.url,
        httpVersion: "HTTP/1.1",
        cookies: [],
        headers: pairs(sent.headers),
        queryString: url ? [...url.searchParams].map(([name, value]) => ({ name, value })) : [],
        ...(sent.body !== undefined && {
          postData: {
            mimeType: sent.headers["content-type"] ?? "",
            text: cut(sent.body, maxBody),
          },
        }),
        headersSize: -1,
        bodySize: sent.body?.length ?? 0,
      },
      response: {
        status: response?.status ?? 0,
        statusText: response ? "" : redactor.redact(messageOf(exchange.error)),
        httpVersion: "HTTP/1.1",
        cookies: [],
        // Set-Cookie and other sensitive headers are masked by name.
        headers: pairs(redactor.redactDeep(withoutCookies(response?.headers ?? {}))),
        content: {
          size: response?.bytes?.byteLength ?? response?.body.length ?? 0,
          mimeType: type,
          ...(response && { text: harText(exchange, redactor, maxBody) }),
        },
        redirectURL: "",
        headersSize: -1,
        bodySize: response?.body.length ?? -1,
      },
      cache: {},
      timings: { send: 0, wait: exchange.durationMs, receive: 0 },
    };
    started += exchange.durationMs;
    return entry;
  });
  return JSON.stringify(
    { log: { version: "1.2", creator: { name: "Spectarum", version: "1" }, entries } },
    null,
    2,
  );
}

function harText(exchange: RecordedExchange, redactor: Redactor, maxBody: number): string {
  const response = exchange.response;
  if (!response || response.body.length === 0) return "";
  const type = response.headers["content-type"] ?? "";
  if (type !== "" && !/json|text|xml|html|javascript|x-www-form-urlencoded/i.test(type))
    return `[${response.bytes?.byteLength ?? response.body.length} bytes, ${type}]`;
  return cut(redactor.redactBody(response.body), maxBody);
}

function withoutCookies(headers: Readonly<Record<string, string>>): Record<string, string> {
  return Object.fromEntries(Object.entries(headers).filter(([name]) => name !== "set-cookie"));
}

function safeUrl(url: string): URL | undefined {
  try {
    return new URL(url);
  } catch {
    return undefined;
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
