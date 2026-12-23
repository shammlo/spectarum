import { CASE_KINDS } from "@spectarum/core";
import { startRun } from "@spectarum/core/internal/node";

/** What the config's `spectarum()` takes. */
export interface SpectarumConfigOptions {
  /**
   * Tags your suites use, so `vitest --tags-filter smoke` can select them. Vitest filters only
   * on tags its config declares; undeclared ones are still allowed on tests. The tags generated
   * cases carry (`happy`, `validation`, `list`, `access`) are always declared.
   */
  readonly tags?: readonly string[];
  /**
   * For suites of `@spectarum/appium`: test files run one after another, as a device shows one app at
   * a time, and a test may take two minutes, as an app is slower than a page. Defaults to `false`.
   */
  readonly mobile?: boolean;
}

/** What `spectarum()` adds to Vitest's `test` config. */
export interface SpectarumVitestConfig {
  /** Your setup file, run before every test file. */
  readonly setupFiles: string[];
  /** Tests may carry tags the config does not declare. */
  readonly strictTags: false;
  /** The declared tags: yours, and those generated cases carry. */
  readonly tags: { name: string }[];
  /** With `mobile`: one test file at a time. */
  readonly fileParallelism?: false;
  /** With `mobile`: how long a test may take, in milliseconds. */
  readonly testTimeout?: number;
  /** With `mobile`: how long a hook may take, in milliseconds. */
  readonly hookTimeout?: number;
}

const MOBILE = { fileParallelism: false, testTimeout: 120_000, hookTimeout: 120_000 } as const;

/**
 * Adds Spectarum to `vitest.config.ts`: runs your setup file (which calls `configure()`) before
 * every test file, declares your tags, and fixes the run id once so every worker shares it. Tests
 * that never call your API need no setup file: `spectarum({ mobile: true })`.
 *
 * @example
 * // vitest.config.ts
 * import { defineConfig } from "vitest/config";
 * import { spectarum } from "@spectarum/vitest/config";
 *
 * export default defineConfig({
 *   test: {
 *     ...spectarum("./spectarum.setup.ts", { tags: ["smoke"] }),
 *     include: ["unit/**\/*.test.ts"],
 *   },
 * });
 */
export function spectarum(
  setupFile: string,
  options?: SpectarumConfigOptions,
): SpectarumVitestConfig;
export function spectarum(options?: SpectarumConfigOptions): SpectarumVitestConfig;
export function spectarum(
  first?: string | SpectarumConfigOptions,
  second?: SpectarumConfigOptions,
): SpectarumVitestConfig {
  const setupFile = typeof first === "string" ? first : undefined;
  const options = (typeof first === "string" ? second : first) ?? {};
  // The run id for every worker; this process deletes the run's shared tokens on exit.
  startRun();
  return {
    setupFiles: setupFile === undefined ? [] : [setupFile],
    strictTags: false,
    tags: [...new Set([...CASE_KINDS, ...(options.tags ?? [])])].map((name) => ({ name })),
    ...(options.mobile && MOBILE),
  };
}
