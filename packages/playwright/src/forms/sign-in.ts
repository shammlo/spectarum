import { type Page, test } from "@playwright/test";
import type { HttpClient } from "@spectarum/core";

/**
 * How the app keeps its session in the browser: a token in web storage, or a cookie. The token is
 * the platform's: what its auth strategy sends, without the scheme (`Bearer`).
 */
export type BrowserSession =
  | {
      /** `"sessionStorage"` or `"localStorage"`. */
      readonly storage: "sessionStorage" | "localStorage";
      /** The key the app reads: `"token"`. */
      readonly key: string;
      /** What to store, from the auth headers. Defaults to the token without its scheme. */
      readonly value?: (headers: Readonly<Record<string, string>>) => string;
      /**
       * The app's origins, the only pages that get the token: `"https://app.example.com"`.
       * Defaults to the origin of the platform's base URL and of Playwright's `baseURL`. Another
       * site the page opens or frames never sees it.
       */
      readonly origin?: string | readonly string[];
    }
  | {
      /** The cookie the app reads. */
      readonly cookie: string;
      /** Where the cookie is sent. Defaults to the platform's base URL. */
      readonly url?: string;
      readonly value?: (headers: Readonly<Record<string, string>>) => string;
    };

/**
 * Signs the browser in without the login page: the platform's auth strategy signs in through the
 * API (once per worker), and the token is put where the app looks for it before any of its scripts
 * run. Pages opened after this start signed in.
 *
 * @example
 * test("edits a product", async ({ page, api }) => {
 *   await signIn(page, api.platform("admin"), { storage: "sessionStorage", key: "token" });
 *   await page.goto("/app/products/new");
 * });
 */
export async function signIn(page: Page, http: HttpClient, session: BrowserSession): Promise<void> {
  const headers = await http.authHeaders();
  const value = session.value ? session.value(headers) : tokenOf(headers, http.platform.name);
  if ("storage" in session) {
    const origins = originsOf(session.origin, http.platform.baseUrl);
    // The script runs in every frame of every page the browser opens: only the app's get the token.
    await page.addInitScript(
      ({ storage, key, value, origins }) => {
        if (origins.includes(window.location.origin)) window[storage].setItem(key, value);
      },
      { storage: session.storage, key: session.key, value, origins },
    );
    return;
  }
  await page
    .context()
    .addCookies([{ name: session.cookie, value, url: session.url ?? http.platform.baseUrl }]);
}

/** The origins a token is stored for: the ones given, else the API's and Playwright's `baseURL`. */
function originsOf(given: string | readonly string[] | undefined, api: string): string[] {
  const origin = (url: string, what: string) => {
    try {
      return new URL(url).origin;
    } catch {
      throw new TypeError(`signIn: ${what} ${JSON.stringify(url)} is not a URL with an origin.`);
    }
  };
  if (given !== undefined) {
    return (typeof given === "string" ? [given] : [...given]).map((url) => origin(url, "origin"));
  }
  const origins = new Set([origin(api, "the platform's base URL")]);
  const app = baseUrl();
  if (app !== undefined) origins.add(origin(app, "Playwright's baseURL"));
  return [...origins];
}

/** Playwright's `baseURL` for the running test's project, if any. */
function baseUrl(): string | undefined {
  try {
    return test.info().project.use.baseURL;
  } catch {
    return undefined; // not inside a Playwright test
  }
}

function tokenOf(headers: Readonly<Record<string, string>>, platform: string): string {
  const header = headers.authorization;
  if (header === undefined) {
    const names = Object.keys(headers);
    throw new Error(
      `signIn: the ${platform} platform's auth sends ${names.length > 0 ? names.join(", ") : "no headers"}, not an Authorization header; give the session a value(headers) that returns what the app stores.`,
    );
  }
  return header.replace(/^\S+\s+/, "");
}
