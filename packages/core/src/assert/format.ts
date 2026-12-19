const MAX_VALUE = 80;

/** A short, readable rendering of a value for messages: `"Arc lamp"`, `42`, `{"id":1,…}`. */
export function show(value: unknown, max = MAX_VALUE): string {
  if (value === undefined) return "undefined";
  if (typeof value === "string") {
    if (value.length > max)
      return `"${value.slice(0, Math.max(8, max - 20))}…" (${value.length} chars)`;
    return JSON.stringify(value);
  }
  if (typeof value === "bigint") return `${value}n`;
  if (value instanceof Date) return value.toISOString();
  let text: string;
  try {
    text = JSON.stringify(value) ?? String(value);
  } catch {
    text = String(value);
  }
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/**
 * A body for failure messages: one line when short, pretty JSON otherwise, with long
 * strings abbreviated and the whole cut to `max` characters.
 */
export function block(value: unknown, max = 1200): string {
  if (value === undefined || value === null || value === "") return "(empty)";
  if (typeof value === "string") return cut(value, max);
  const abbreviate = (_key: string, item: unknown) =>
    typeof item === "string" && item.length > LONG_STRING
      ? `${item.slice(0, 24)}…(${item.length} chars)`
      : item;
  const compact = JSON.stringify(value, abbreviate);
  if (compact === undefined) return String(value);
  if (compact.length <= ONE_LINE) return compact;
  return cut(JSON.stringify(value, abbreviate, 2), max);
}

const LONG_STRING = 60;
const ONE_LINE = 100;

function cut(text: string, max: number): string {
  return text.length > max
    ? `${text.slice(0, max)}\n… (${text.length - max} more characters)`
    : text;
}

export function indent(text: string, spaces = 2): string {
  const pad = " ".repeat(spaces);
  return text
    .split("\n")
    .map((line) => (line ? pad + line : line))
    .join("\n");
}

const STATUS_TEXT: Readonly<Record<number, string>> = {
  200: "OK",
  201: "Created",
  202: "Accepted",
  204: "No Content",
  301: "Moved Permanently",
  302: "Found",
  304: "Not Modified",
  400: "Bad Request",
  401: "Unauthorized",
  403: "Forbidden",
  404: "Not Found",
  405: "Method Not Allowed",
  409: "Conflict",
  410: "Gone",
  413: "Content Too Large",
  415: "Unsupported Media Type",
  422: "Unprocessable Content",
  429: "Too Many Requests",
  500: "Internal Server Error",
  502: "Bad Gateway",
  503: "Service Unavailable",
  504: "Gateway Timeout",
};

/** `201 Created`, `422 Unprocessable Content`, `599`. */
export function statusLine(status: number): string {
  const text = STATUS_TEXT[status];
  return text ? `${status} ${text}` : String(status);
}
