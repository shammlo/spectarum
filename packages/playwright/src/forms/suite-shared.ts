import type { Page } from "@playwright/test";
import {
  type CaseContext,
  type RegisteredResources,
  slug,
  type TestCase,
  testCase,
  type WebSuiteDefaults,
} from "@spectarum/core";
import { rejectUnknown } from "@spectarum/core/internal";
import { type BrowserSession, signIn } from "./sign-in.js";

/** How `formSuite` signs the browser in through the API. */
export type SuiteSignIn = BrowserSession & {
  /** The platform whose auth signs in. Defaults to the spec's resource's. */
  readonly platform?: string;
  /** Sign in as a persona from `access.personas`, or a user with these permissions. */
  readonly as?: string | readonly string[];
};

/** A case's context, with the test's page; `api` is typed by the resources you register. */
export interface FormCaseContext extends CaseContext<RegisteredResources> {
  /** The test's page. */
  readonly page: Page;
}

/** Signs the case's page in through a platform's API, as the user `how.as` names, if any. */
export async function signInAt(platform: string, how: SuiteSignIn, context: FormCaseContext) {
  const http =
    how.as === undefined
      ? context.http(platform)
      : (await context.as(how.as as never)).http(platform);
  await context.step("sign in through the API", () => signIn(context.page, http, how));
}

export function withSkips(
  nodes: readonly TestCase[],
  skip: Readonly<Record<string, string>> | undefined,
  where: string,
): TestCase[] {
  if (!skip) return [...nodes];
  const byKey = new Map<string, number>();
  nodes.forEach((node, i) => {
    byKey.set(node.title, i);
    byKey.set(slug(node.title), i);
  });
  const reasons = new Map<number, string>();
  for (const [key, reason] of Object.entries(skip)) {
    const at = byKey.get(key);
    if (at === undefined) {
      throw new TypeError(
        `${where}: skip names no case "${key}" (cases: ${nodes.map((n) => n.title).join(", ")}).`,
      );
    }
    reasons.set(at, reason);
  }
  return nodes.map((node, i) => {
    const reason = reasons.get(i);
    if (reason === undefined) return node;
    return testCase(node.title, node.body, { ...(node.tags && { tags: node.tags }), skip: reason });
  });
}

export function pageOf(context: CaseContext, where: string): Page {
  const page = context.fixtures.page;
  if (!page) throw new Error(`${where}: this runner gives no page; run form suites on Playwright.`);
  return page;
}

const WEB_KEYS = { a11y: 1, boundaries: 1, keyboard: 1 } satisfies Record<
  keyof WebSuiteDefaults,
  1
>;

/** The config's `suites.web` settings a kind of suite takes: a table has no boundaries to try. */
export function webDefaults<K extends keyof WebSuiteDefaults>(
  web: WebSuiteDefaults,
  takes: readonly K[],
): Pick<WebSuiteDefaults, K> {
  rejectUnknown("suites.web", web, WEB_KEYS);
  return Object.fromEntries(
    takes.flatMap((key) => (web[key] === undefined ? [] : [[key, web[key]]])),
  ) as Pick<WebSuiteDefaults, K>;
}
