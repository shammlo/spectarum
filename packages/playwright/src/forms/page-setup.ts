import type { Page, Route } from "@playwright/test";
import {
  type BrowserMatrix,
  type BrowserOptions,
  browserMatrix,
  type PlanNode,
  suite,
  type TestSuite,
} from "@spectarum/core";
import { browserProblems } from "@spectarum/core/internal";

/**
 * What a mocked request answers. `body` is sent as JSON unless it is a string; `delayMs` holds the
 * answer back (a slow API); `abort: true` fails the request as a network error would.
 */
export interface MockAnswer {
  /** Defaults to 200. */
  readonly status?: number;
  /** The answer's body: JSON unless it is a string. */
  readonly body?: unknown;
  /** The answer's headers. */
  readonly headers?: Readonly<Record<string, string>>;
  /** Holds the answer back this many milliseconds, as a slow API would. */
  readonly delayMs?: number;
  /** Fails the request as a network error would, instead of answering. */
  readonly abort?: boolean;
}

/**
 * Requests the page sends, answered without the server: `"GET /api/items"` (any origin; `*`
 * matches within a path segment, `**` across them; `*` as the method matches any).
 */
export type Mocks = Readonly<Record<string, MockAnswer>>;

/** The browser's clock, for pages that show dates or count down: `page.clock` underneath. */
export interface ClockOptions {
  /** What time the page starts at: `"2026-03-01T09:00:00Z"`, or epoch milliseconds. */
  readonly time: string | number;
}

/** What the page suites share for the browser their cases run in. */
export interface PageSetupOptions {
  /** The browser every case runs in: `{ locale: "ar", timezone: "Asia/Baghdad" }`. Playwright only. */
  readonly browser?: BrowserOptions;
  /**
   * Runs every case once per browser, each a suite named after it: `["mobile", "rtl"]`, or
   * `{ "small phone": { viewport: { width: 320, height: 568 } } }`. Playwright only.
   */
  readonly matrix?: BrowserMatrix;
  /** Starts the page's clock at a fixed time, so dates and timers show the same on every run. */
  readonly clock?: ClockOptions;
  /**
   * Answers these requests without the server: error, empty and slow states. Set after
   * `beforeOpen`, so they win over routes it adds.
   */
  readonly mock?: Mocks;
}

export const PAGE_SETUP_KEYS = { browser: 1, matrix: 1, clock: 1, mock: 1 } as const;

const METHOD = /^(\*|GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS)$/;

/** What is wrong with the page setup options, one line each. */
export function pageSetupProblems(options: PageSetupOptions): string[] {
  const problems = browserProblems(options.browser);
  const { clock, mock } = options;
  if (clock !== undefined) {
    const time = (clock as { time?: unknown } | null)?.time;
    const valid =
      (typeof time === "number" && Number.isFinite(time)) ||
      (typeof time === "string" && !Number.isNaN(Date.parse(time)));
    if (!valid)
      problems.push('clock.time: must be a date such as "2026-03-01T09:00:00Z" or epoch ms');
  }
  if (mock !== undefined) {
    if (typeof mock !== "object" || mock === null || Array.isArray(mock)) {
      problems.push('mock: must be an object such as { "GET /api/items": { status: 500 } }');
    } else {
      for (const [key, answer] of Object.entries(mock)) problems.push(...mockProblems(key, answer));
    }
  }
  return problems;
}

function mockProblems(key: string, answer: unknown): string[] {
  const at = `mock["${key}"]`;
  const [method, path, ...rest] = key.split(" ");
  const problems: string[] = [];
  if (rest.length > 0 || !method || !METHOD.test(method) || !path?.startsWith("/")) {
    problems.push(`${at}: the key must be a method and a path, such as "GET /api/items"`);
  }
  if (typeof answer !== "object" || answer === null || Array.isArray(answer)) {
    return [...problems, `${at}: must be an answer such as { status: 500 }`];
  }
  const { status, delayMs, headers, abort, ...unknown } = answer as Record<string, unknown>;
  for (const name of Object.keys(unknown)) {
    if (name !== "body")
      problems.push(
        `${at}.${name}: unknown option (expected status, body, headers, delayMs or abort)`,
      );
  }
  if (
    status !== undefined &&
    !(typeof status === "number" && Number.isInteger(status) && status >= 100 && status <= 599)
  ) {
    problems.push(`${at}.status: must be an HTTP status from 100 to 599`);
  }
  if (
    delayMs !== undefined &&
    !(typeof delayMs === "number" && delayMs >= 0 && delayMs <= 60_000)
  ) {
    problems.push(`${at}.delayMs: must be a number of milliseconds from 0 to 60000`);
  }
  if (abort !== undefined && typeof abort !== "boolean") {
    problems.push(`${at}.abort: must be true or false`);
  }
  if (
    headers !== undefined &&
    (typeof headers !== "object" ||
      headers === null ||
      Object.values(headers).some((value) => typeof value !== "string"))
  ) {
    problems.push(`${at}.headers: must map header names to strings`);
  }
  return problems;
}

/** A path pattern as a regular expression: `*` within a segment, `**` across them. */
export function pathPattern(path: string): RegExp {
  const source = path
    .split("**")
    .map((part) =>
      part
        .split("*")
        .map((text) => text.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
        .join("[^/]*"),
    )
    .join(".*");
  return new RegExp(`^${source}$`);
}

/**
 * Answers the page's requests that match `mocks` without the server. Call it before the page
 * loads; requests that match no mock go to the server as usual.
 *
 * @example
 * await mockRoutes(page, { "GET /api/items": { status: 200, body: [] } }); // the empty state
 */
export async function mockRoutes(page: Page, mocks: Mocks): Promise<void> {
  const rules = Object.entries(mocks).map(([key, answer]) => {
    const [method, path] = key.split(" ") as [string, string];
    return { method, pattern: pathPattern(path), answer };
  });
  const ruleFor = (method: string, url: URL) =>
    rules.find(
      (rule) => (rule.method === "*" || rule.method === method) && rule.pattern.test(url.pathname),
    );
  await page.route(
    (url) => rules.some((rule) => rule.pattern.test(url.pathname)),
    async (route: Route) => {
      const request = route.request();
      const rule = ruleFor(request.method(), new URL(request.url()));
      if (!rule) {
        await route.fallback();
        return;
      }
      const { answer } = rule;
      if (answer.delayMs) await new Promise((resolve) => setTimeout(resolve, answer.delayMs));
      if (answer.abort) {
        await route.abort("failed");
        return;
      }
      const text = typeof answer.body === "string";
      await route.fulfill({
        status: answer.status ?? 200,
        ...(answer.headers && { headers: { ...answer.headers } }),
        ...(answer.body === undefined
          ? {}
          : text
            ? { body: answer.body as string }
            : { json: answer.body }),
      });
    },
  );
}

/** Sets the case's page up before it opens: its clock, then its mocks. */
export async function setUpPage(page: Page, options: PageSetupOptions): Promise<void> {
  if (options.clock) {
    const time = options.clock.time;
    await page.clock.install({ time: typeof time === "number" ? time : new Date(time) });
  }
  if (options.mock && Object.keys(options.mock).length > 0) await mockRoutes(page, options.mock);
}

/**
 * The suite of a page's cases: the cases themselves, or with a `matrix`, one suite per browser
 * holding them all. Throws a TypeError naming each bad option.
 */
export function pageSuite(
  title: string,
  nodes: readonly PlanNode[],
  options: PageSetupOptions & {
    readonly tags?: readonly string[];
    readonly serial?: boolean;
  },
  where: string,
): TestSuite {
  const problems = pageSetupProblems(options);
  if (problems.length > 0) throw new TypeError(`${where}: ${problems.join("; ")}.`);
  const children =
    options.matrix === undefined
      ? nodes
      : browserMatrix(options.matrix, where).map(([name, browser]) =>
          suite(name, nodes, { browser }),
        );
  return suite(title, children, {
    needs: ["page"],
    ...(options.tags && { tags: options.tags }),
    ...(options.serial && { serial: true }),
    ...(options.browser && { browser: options.browser }),
  });
}
