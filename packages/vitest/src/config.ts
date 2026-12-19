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
}

/** What `spectarum()` adds to Vitest's `test` config. */
export interface SpectarumVitestConfig {
  /** Your setup file, run before every test file. */
  readonly setupFiles: string[];
  /** Tests may carry tags the config does not declare. */
  readonly strictTags: false;
  /** The declared tags: yours, and those generated cases carry. */
  readonly tags: { name: string }[];
}

/**
 * Adds Spectarum to `vitest.config.ts`: runs your setup file (which calls `configure()`) before
 * every test file, declares your tags, and fixes the run id once so every worker shares it.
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
  options: SpectarumConfigOptions = {},
): SpectarumVitestConfig {
  // The run id for every worker; this process deletes the run's shared tokens on exit.
  startRun();
  return {
    setupFiles: [setupFile],
    strictTags: false,
    tags: [...new Set([...CASE_KINDS, ...(options.tags ?? [])])].map((name) => ({ name })),
  };
}
