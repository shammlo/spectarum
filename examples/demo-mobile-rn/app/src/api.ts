/**
 * The demo API, as the Android emulator reaches the machine it runs on (10.0.2.2). Set
 * EXPO_PUBLIC_API_URL when building to point elsewhere.
 */
const API_URL = process.env.EXPO_PUBLIC_API_URL ?? "http://10.0.2.2:4010";

/** The demo API's own admin account: it exists only in the demo's in-memory store. */
const DEMO_ADMIN = { email: "admin@spectarum.store", password: "spectarum-admin" };

/** A category as the demo API returns it. */
export interface Category {
  readonly id: number;
  readonly name: string;
  readonly description: string | null;
}

/** Signs in with what was typed: the user's email, or what the API says is wrong. */
export async function signIn(
  email: string,
  password: string,
): Promise<{ email: string } | { problem: string }> {
  const login = await fetch(`${API_URL}/api/v1/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  const answer = (await login.json()) as { access_token?: string; detail?: string };
  if (!login.ok) return { problem: answer.detail ?? `The API answered ${login.status}` };
  const me = await fetch(`${API_URL}/api/v1/auth/me`, {
    headers: { authorization: `Bearer ${answer.access_token}` },
  });
  return ((await me.json()) as { data: { email: string } }).data;
}

/** Calls the demo API as its admin: the status and the JSON body, a record out of its `data`. */
export async function call(
  method: "GET" | "POST" | "PUT" | "DELETE",
  path: string,
  body?: unknown,
): Promise<{ status: number; ok: boolean; body: Record<string, unknown> }> {
  const login = await fetch(`${API_URL}/api/v1/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(DEMO_ADMIN),
  });
  const { access_token: token } = (await login.json()) as { access_token: string };
  const response = await fetch(`${API_URL}/api/v1${path}`, {
    method,
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  const json = text === "" ? {} : (JSON.parse(text) as Record<string, unknown>);
  // A record arrives as `{ data: {…} }`, a list as `{ data: […], meta: {…} }`.
  const { data } = json;
  const record = typeof data === "object" && data !== null && !Array.isArray(data);
  return {
    status: response.status,
    ok: response.ok,
    body: record ? (data as Record<string, unknown>) : json,
  };
}

/** The name error of a DRF-style answer, `{ "name": ["category with this name already exists."] }`. */
export function nameError(answer: { status: number; body: Record<string, unknown> }): string {
  const name = answer.body.name;
  return Array.isArray(name) ? String(name[0]) : `The API answered ${answer.status}`;
}
