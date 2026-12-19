import { useEffect } from "react";

// The API token, requests and server errors, shared by every page.

const TOKEN = "spectarum-demo-token";

export const getToken = () => sessionStorage.getItem(TOKEN);
export const saveToken = (token: string) => sessionStorage.setItem(TOKEN, token);
export const clearToken = () => sessionStorage.removeItem(TOKEN);

/** Sends the browser to the login page, back here once signed in. */
function toLogin() {
  location.assign(`/app/login?next=${encodeURIComponent(location.pathname)}`);
}

/** Redirects to the login page when there is no token. Returns whether there is one. */
export function useRequireLogin(): boolean {
  const token = getToken();
  useEffect(() => {
    if (!token) toLogin();
  }, [token]);
  return token !== null;
}

export interface ApiResponse<T = unknown> {
  ok: boolean;
  status: number;
  data: T;
  headers: Headers;
}

/**
 * Calls the demo API. JSON bodies are sent as JSON, a FormData as multipart. `headers` adds
 * request headers, such as `If-Match` with the version an edit started from.
 */
// biome-ignore lint/suspicious/noExplicitAny: the pages read the API's JSON as they need it.
export async function api<T = any>(
  method: string,
  path: string,
  body?: unknown,
  options: { headers?: Record<string, string> } = {},
): Promise<ApiResponse<T>> {
  const headers: Record<string, string> = { accept: "application/json", ...options.headers };
  const token = getToken();
  if (token) headers.authorization = `Bearer ${token}`;
  let payload: BodyInit | undefined;
  if (body instanceof FormData) {
    payload = body;
  } else if (body !== undefined) {
    headers["content-type"] = "application/json";
    payload = JSON.stringify(body);
  }
  const response = await fetch(`/api/v1${path}`, { method, headers, body: payload ?? null });
  if (response.status === 401 && token) {
    sessionStorage.removeItem(TOKEN);
    toLogin();
  }
  const data = response.status === 204 ? null : await response.json().catch(() => null);
  return { ok: response.ok, status: response.status, data, headers: response.headers };
}

/** Builds a multipart body from fields (lists joined by commas) and files; empty files are left out. */
export function formData(
  fields: Record<string, string | number | null | undefined | readonly string[]>,
  files: Record<string, File | null | undefined> = {},
): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined) continue;
    data.append(key, value === null ? "" : Array.isArray(value) ? value.join(",") : String(value));
  }
  for (const [key, file] of Object.entries(files)) if (file) data.append(key, file);
  return data;
}

/**
 * Flattens a DRF error body with nested errors (`{ items: [{}, { quantity: ["..."] }] }`) to
 * one message per path: `{ "items.1.quantity": "..." }`. `detail` and `code` are left out.
 */
export function flatErrors(body: unknown, prefix = ""): Record<string, string> {
  const found: Record<string, string> = {};
  if (body === null || typeof body !== "object") return found;
  for (const [key, value] of Object.entries(body)) {
    if (!prefix && (key === "code" || key === "detail")) continue;
    const path = prefix ? `${prefix}.${key}` : key;
    if (Array.isArray(value) && value.every((item) => typeof item === "string")) {
      if (value.length > 0) found[path] = value.join(" ");
    } else if (typeof value === "string") {
      found[path] = value;
    } else {
      Object.assign(found, flatErrors(value, path));
    }
  }
  return found;
}

/**
 * Splits a DRF error body (`{ "name": ["This field is required."] }`) into messages for the
 * form's fields and the rest, for the form's alert. `names` maps API fields to form fields
 * (`{ category_id: "category" }`).
 */
export function serverErrors(
  body: unknown,
  fields: readonly string[],
  names: Record<string, string> = {},
): { fields: [string, string][]; rest: string } {
  const matched: [string, string][] = [];
  const rest: string[] = [];
  for (const [key, messages] of Object.entries((body ?? {}) as Record<string, unknown>)) {
    if (key === "code") continue;
    const message = Array.isArray(messages) ? messages.join(" ") : String(messages);
    const name = names[key] ?? key;
    if (fields.includes(name)) matched.push([name, message]);
    else rest.push(message);
  }
  return { fields: matched, rest: rest.join(" ") };
}
