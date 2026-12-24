import type { Resource, Suites } from "@spectarum/core";
import { declarePlan, executeCase } from "@spectarum/core/internal";
import { describe } from "vitest";
import { configuredConfig, configuredOptions, test } from "./fixtures.js";

type Resources = Readonly<Record<string, Resource>>;

/**
 * Declares every case of `suites` as a Vitest test: each suite becomes a `describe`, each case a
 * `test`. Tags become Vitest tags (`vitest --tags-filter smoke`); `skip` and `only` work as in
 * Vitest. Cases that need a browser (`needs: ["page"]`, such as form suites) are skipped: run
 * them with `@spectarum/playwright`. Call it at the top level of a test file.
 *
 * Cases that never call your API, such as an app's form, need no `configure()`. An app opened by
 * `@spectarum/appium` is closed when the file ends.
 *
 * @example
 * // unit/api.test.ts
 * import { register } from "@spectarum/vitest";
 * import * as suites from "../suites/index.js";
 *
 * register(suites);
 */
export function register(suites: Suites): void {
  declarePlan(
    suites as Suites<Resources>,
    {
      suite(node, children) {
        // Cases in a file run one at a time unless made concurrent; `serial` keeps them so.
        describe(
          node.title,
          { skip: !!node.skip, only: !!node.only, ...(node.serial && { concurrent: false }) },
          () => children(),
        );
      },
      case(node, planned) {
        // Vitest gives no runner fixtures, so a case that needs one cannot run here.
        const skip = !!node.skip || (planned.needs?.length ?? 0) > 0;
        test(node.title, { skip, only: !!node.only, tags: [...planned.tags] }, async ({
          _session,
          annotate,
        }) => {
          // Vitest decides skip and only; the case always runs once it gets here.
          const strictCleanup = configuredOptions()?.strictCleanup;
          const result = await executeCase({ ...planned, status: "run" }, _session, {
            ...(strictCleanup !== undefined && { strictCleanup }),
          });
          if (result.cleanup && !result.cleanup.ok) {
            await annotate(String(result.cleanup), "spectarum: cleanup");
          }
          if (result.status === "failed") throw result.error;
        });
      },
    },
    configuredConfig(),
  );
}
