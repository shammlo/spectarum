import type { Page } from "@playwright/test";
import { FormError } from "./locate.js";

/** How serious axe rates a violation, from least to most. */
export type Impact = "minor" | "moderate" | "serious" | "critical";

/** How a suite's accessibility case checks its page, with axe. */
export interface A11yOptions {
  /** The axe rule tags to run. Defaults to WCAG 2.0 and 2.1, levels A and AA. */
  readonly tags?: readonly string[];
  /** Rule ids to leave out, e.g. a known issue: `["color-contrast"]`. */
  readonly disable?: readonly string[];
  /** The least impact that fails the case. Defaults to `"serious"`: serious and critical. */
  readonly impact?: Impact;
  /** CSS selectors to check only within, e.g. the form and not the app's shell. */
  readonly include?: readonly string[];
  /** CSS selectors to leave out, e.g. a third-party map. */
  readonly exclude?: readonly string[];
}

/** The title of the accessibility case every suite adds with `a11y`. */
export const A11Y_CASE = "has no accessibility violations";

const DEFAULT_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"];
const RANK: Record<Impact, number> = { minor: 0, moderate: 1, serious: 2, critical: 3 };

interface AxeResult {
  readonly violations: readonly {
    readonly id: string;
    readonly impact?: string | null;
    readonly help: string;
    readonly helpUrl: string;
    readonly nodes: readonly { readonly target: readonly unknown[] }[];
  }[];
}

interface AxeBuilderLike {
  withTags(tags: string[]): AxeBuilderLike;
  disableRules(rules: string[]): AxeBuilderLike;
  include(selector: string): AxeBuilderLike;
  exclude(selector: string): AxeBuilderLike;
  analyze(): Promise<AxeResult>;
}

/** How long to wait for a page's animations to finish before checking it, in milliseconds. */
const ANIMATIONS = 5000;

/**
 * Waits for the page's animations to finish, such as a dialog fading in: axe checks colours as
 * they are, and text half faded in has too little contrast. Animations that never end (a spinner)
 * are not waited for, and after a few seconds the check runs anyway.
 */
async function animationsDone(page: Page): Promise<void> {
  try {
    await page.waitForFunction(
      () =>
        document
          .getAnimations()
          .every(
            (animation) =>
              animation.playState !== "running" ||
              animation.effect?.getComputedTiming().iterations === Number.POSITIVE_INFINITY,
          ),
      undefined,
      { timeout: ANIMATIONS },
    );
  } catch {
    // Still animating: check the page as it is.
  }
}

/** The suites' `a11y` option as options: `true` is every default. */
export function a11yOptions(a11y: boolean | A11yOptions | undefined): A11yOptions | undefined {
  if (a11y === undefined || a11y === false) return undefined;
  return a11y === true ? {} : a11y;
}

/**
 * Runs axe on the page as it is and fails with every violation at or above `impact`, each with
 * its rule, help link and an element it found. Needs `@axe-core/playwright` installed.
 */
export async function expectAccessible(
  page: Page,
  options: A11yOptions,
  what: string,
): Promise<void> {
  let Builder: new (options: { page: Page }) => AxeBuilderLike;
  try {
    // A module name in a variable: the package is optional, so bundlers and tsc leave it alone.
    const name = "@axe-core/playwright";
    ({ default: Builder } = (await import(name)) as {
      default: new (options: { page: Page }) => AxeBuilderLike;
    });
  } catch {
    throw new FormError(
      `${what}: the accessibility case needs @axe-core/playwright. Install it: pnpm add -D @axe-core/playwright`,
    );
  }
  await animationsDone(page);
  let builder = new Builder({ page }).withTags([...(options.tags ?? DEFAULT_TAGS)]);
  if (options.disable?.length) builder = builder.disableRules([...options.disable]);
  for (const selector of options.include ?? []) builder = builder.include(selector);
  for (const selector of options.exclude ?? []) builder = builder.exclude(selector);
  const { violations } = await builder.analyze();
  const least = RANK[options.impact ?? "serious"];
  const counted = violations.filter(
    (violation) => (RANK[violation.impact as Impact] ?? RANK.critical) >= least,
  );
  if (counted.length === 0) return;
  const lines = counted.map((violation) => {
    const first = violation.nodes[0]?.target.map(String).join(" ") ?? "";
    const more = violation.nodes.length > 1 ? ` and ${violation.nodes.length - 1} more` : "";
    return `  - ${violation.id} (${violation.impact ?? "unknown"}): ${violation.help}, at ${first}${more}. ${violation.helpUrl}`;
  });
  throw new FormError(
    `${what}: ${counted.length} accessibility ${counted.length === 1 ? "violation" : "violations"}:\n${lines.join("\n")}`,
  );
}
