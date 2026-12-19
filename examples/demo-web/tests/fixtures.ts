import { type APIRequestContext, test as base, expect } from "@playwright/test";
import { DEMO_USERS } from "@spectarum-examples/demo-api/credentials";

export { expect };

/** A 1×1 PNG. */
export const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

interface Fixtures {
  /** The API as the admin, for setup and cleanup. */
  admin: Admin;
  /** A value no other test uses: `ui-<worker>-<n>-<random>`. */
  unique: (prefix?: string) => string;
}

interface Admin {
  get(path: string): Promise<unknown>;
  /** Sends `data` and returns the response's `data`; expects a 201. */
  post(path: string, data: unknown): Promise<unknown>;
  /** Deleted when the test ends, children first. */
  cleanup(path: string): void;
}

let counter = 0;

export const test = base.extend<Fixtures>({
  admin: async ({ request }, use) => {
    const token = await login(request);
    const headers = { authorization: `Bearer ${token}` };
    const paths: string[] = [];
    await use({
      async get(path) {
        const response = await request.get(`/api/v1${path}`, { headers });
        return response.json();
      },
      async post(path, data) {
        const response = await request.post(`/api/v1${path}`, { headers, data });
        expect(response.status(), `POST ${path}`).toBe(201);
        return ((await response.json()) as { data: unknown }).data;
      },
      cleanup: (path) => void paths.push(path),
    });
    for (const path of paths.reverse()) {
      const response = await request.delete(`/api/v1${path}`, { headers });
      expect([204, 404], `cleanup ${path}`).toContain(response.status());
    }
  },
  // biome-ignore lint/correctness/noEmptyPattern: Playwright requires a destructuring pattern.
  unique: async ({}, use, testInfo) => {
    await use(
      (prefix = "ui") =>
        `${prefix}-${testInfo.workerIndex}-${++counter}-${Math.random().toString(36).slice(2, 8)}`,
    );
  },
});

/** `test`, with the page signed in as the admin before any of its scripts run. */
export const signedInTest = test.extend({
  page: async ({ page, request }, use) => {
    const token = await login(request);
    await page.addInitScript((value) => {
      sessionStorage.setItem("spectarum-demo-token", value);
    }, token);
    await use(page);
  },
});

/** Signs in as the demo admin through the API and returns the token. */
export async function login(request: APIRequestContext): Promise<string> {
  const response = await request.post("/api/v1/auth/login", { data: DEMO_USERS.admin });
  expect(response.ok()).toBe(true);
  return ((await response.json()) as { access_token: string }).access_token;
}
