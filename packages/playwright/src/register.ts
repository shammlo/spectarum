import type { Page, TestInfo } from "@playwright/test";
import type {
  BrowserOptions,
  CaseResult,
  PlanNode,
  PlannedCase,
  Resource,
  RunnerFixtures,
  Session,
  Suites,
} from "@spectarum/core";
import { createRunContext, declarePlan, executeCase } from "@spectarum/core/internal";
import { fromCaller } from "./caller.js";
import { annotate, registeredConfig, type SpectarumOptions, test } from "./fixtures.js";
import type { A11yOptions } from "./forms/a11y.js";

declare module "@spectarum/core" {
  /** Playwright gives a case that `needs: ["page"]` its own page. */
  interface RunnerFixtures {
    readonly page: Page;
    /** What Playwright records of the page for this test: its `trace` and `video` options. */
    readonly recording: { readonly trace: unknown; readonly video: unknown };
  }
  /** Checks for every web suite, in the config's `suites.web`. A suite's own setting wins. */
  interface WebSuiteDefaults {
    /** Runs axe on each form, table and detail page. Needs `@axe-core/playwright`. */
    readonly a11y?: boolean | A11yOptions;
    /** Each form accepts a value exactly at each of its limits. */
    readonly boundaries?: boolean;
    /** Each form is filled and sent with the keyboard. */
    readonly keyboard?: boolean;
  }
}

type Resources = Readonly<Record<string, Resource>>;

/** What this runner can give a case's `needs`. */
const GIVES = new Set(["page"]);

/**
 * Declares every case of `suites` as a Playwright test: each suite becomes a `test.describe`,
 * each case a `test`, each step a `test.step`. Tags become Playwright tags (`--grep @smoke`),
 * `skip` and `only` work as in Playwright. A case that `needs: ["page"]` (a form suite's) gets
 * the test's page and a screenshot when it fails, and runs even when Spectarum is not configured,
 * as long as it does not call the API. Call it at the top level of a spec file.
 *
 * @example
 * // tests/api.spec.ts
 * import { register } from "@spectarum/playwright";
 * import * as suites from "../suites/index.js";
 *
 * register(suites);
 */
export function register(suites: Suites): void {
  const at = fromCaller(register);
  declarePlan(
    suites as Suites<Resources>,
    {
      suite(node, children) {
        const describe = node.only
          ? test.describe.only
          : node.skip
            ? test.describe.skip
            : test.describe;
        at(describe, [
          node.title,
          details(node),
          () => {
            // "default" runs them in order in one worker, even under fullyParallel; "serial"
            // would also stop at the first failure.
            if (node.serial) test.describe.configure({ mode: "default" });
            if (node.browser) test.use(playwrightUse(node.browser));
            children();
          },
        ]);
      },
      case(node, planned) {
        const declareTest = node.only ? test.only : node.skip ? test.skip : test;
        const unknown = (planned.needs ?? []).filter((name) => !GIVES.has(name));
        if (unknown.length > 0) {
          at(test.skip, [
            node.title,
            details(
              node,
              planned.id,
              `needs ${unknown.join(" and ")}, which Playwright does not give`,
            ),
            () => {},
          ]);
          return;
        }
        if (planned.needs?.includes("page")) {
          const body: TestBody = async (
            { page, _spectarumSession, spectarum, trace, video },
            testInfo,
          ) => {
            const result = await run(planned, _spectarumSession, spectarum, testInfo, {
              page,
              recording: { trace, video },
            });
            if (result.status === "failed") await screenshot(page, testInfo);
            finish(result, testInfo);
          };
          at(declareTest, [node.title, details(node, planned.id), body]);
          return;
        }
        const body: TestBody = async ({ session, spectarum }, testInfo) => {
          finish(await run(planned, session, spectarum, testInfo, {}), testInfo);
        };
        at(declareTest, [node.title, details(node, planned.id), body]);
      },
    },
    registeredConfig(),
  );
}

/** A suite's `browser` as Playwright's options: each case then gets a context made with them. */
export function playwrightUse(browser: BrowserOptions): Record<string, unknown> {
  return {
    ...(browser.viewport && { viewport: { ...browser.viewport } }),
    ...(browser.locale !== undefined && { locale: browser.locale }),
    ...(browser.timezone !== undefined && { timezoneId: browser.timezone }),
    ...(browser.colorScheme !== undefined && { colorScheme: browser.colorScheme }),
    ...(browser.mobile !== undefined && { isMobile: browser.mobile, hasTouch: browser.mobile }),
    ...(browser.userAgent !== undefined && { userAgent: browser.userAgent }),
  };
}

/** A test's body, with Spectarum's fixtures. */
type TestBody = Parameters<typeof test>[2];

/** Calls a Playwright declaration (`test`, `test.describe`…) with its arguments. */
function run(
  planned: PlannedCase<Resources>,
  session: Session<Resources> | undefined,
  spectarum: SpectarumOptions | undefined,
  testInfo: TestInfo,
  fixtures: Partial<RunnerFixtures>,
): Promise<CaseResult> {
  // Playwright decides skip and only; the case always runs once it gets here.
  return executeCase({ ...planned, status: "run" }, session, {
    step: (title, body) => test.step(title, body),
    fixtures,
    ...(session === undefined && {
      run: createRunContext({ workerIndex: testInfo.workerIndex }),
    }),
    ...(spectarum?.strictCleanup !== undefined && { strictCleanup: spectarum.strictCleanup }),
  });
}

function finish(result: CaseResult, testInfo: TestInfo): void {
  if (result.cleanup && !result.cleanup.ok) annotate(testInfo, "cleanup", String(result.cleanup));
  if (result.status === "failed") throw result.error;
}

async function screenshot(page: Page, testInfo: TestInfo): Promise<void> {
  try {
    const body = await page.screenshot({ fullPage: true });
    await testInfo.attach("screenshot", { body, contentType: "image/png" });
  } catch {
    // The page may be closed or crashed; the error says what went wrong.
  }
}

function details(node: PlanNode<Resources>, id?: string, skip?: string) {
  const reason = skip ?? (typeof node.skip === "string" ? node.skip : undefined);
  const annotation = [
    ...(id ? [{ type: "spectarum: id", description: id }] : []),
    ...(reason !== undefined ? [{ type: "skip", description: reason }] : []),
  ];
  return {
    ...(node.tags?.length && {
      tag: node.tags.map((tag) => (tag.startsWith("@") ? tag : `@${tag}`)),
    }),
    ...(annotation.length > 0 && { annotation }),
  };
}
