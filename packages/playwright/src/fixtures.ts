import { test as base, type PlaywrightTestConfig, type TestInfo } from "@playwright/test";
import {
  createSession,
  type RegisteredResources,
  type ResolvedConfig,
  type Resource,
  resolveConfig,
  type Session,
  type SpectarumConfig,
  type TestScope,
} from "@spectarum/core";
import { createRunContext, hostProblem, installedData } from "@spectarum/core/internal";
import { saveLatency, startRun } from "@spectarum/core/internal/node";
import { fileTokenStore, type LoadEnvOptions, loadEnv, nodeTransport } from "@spectarum/core/node";
import {
  MAX_BODY,
  type RequestLogOptions,
  requestHar,
  requestLog,
  requestLogProblem,
} from "./request-log.js";
import { playwrightTransport, type RecordedExchange, SwitchingTransport } from "./transport.js";

type Resources = Readonly<Record<string, Resource>>;

/** What `spectarum()` puts in the Playwright config's `use`. */
export interface SpectarumOptions {
  /** Your `spectarum.config.ts` default export. Resolved once per worker. */
  readonly config: SpectarumConfig;
  /** Every resource, keyed by the name `api` uses: `import * as resources from "./resources"`. */
  readonly resources: Resources;
  /** Validate response bodies against resource schemas. Defaults to `true`. */
  readonly validate?: boolean;
  /**
   * Loads `.env` files into the environment before the config is read: `.env`, `.env.local`,
   * then `.env.<SPECTARUM_ENV>` and `.env.<SPECTARUM_ENV>.local`, from the working directory.
   * Variables already set (CI secrets, shell exports) win. `false` loads none; an object passes
   * options to `loadEnv`, e.g. `{ cwd: "./config" }`. Defaults to `true`.
   */
  readonly envFiles?: boolean | LoadEnvOptions;
  /** Fail a test whose cleanup left records behind. Defaults to `false`: it is annotated. */
  readonly strictCleanup?: boolean;
  /**
   * Record Spectarum's API calls in Playwright traces. Defaults to `false`: a trace keeps every
   * request whole, so it would hold the tokens, API keys and passwords they carry, and traces
   * end up in CI artifacts. Instead, calls are sent with Node's `fetch` (its TLS and proxy
   * settings apply, e.g. `NODE_EXTRA_CA_CERTS`, and a platform's own `tls` and `proxy`), and a failed test, or every test with
   * `trace: "on"`, gets a `spectarum: requests` attachment listing them with secrets masked.
   * Set `true` to see them in the trace viewer while debugging on your own machine.
   */
  readonly traceRequests?: boolean;
  /**
   * Print p50, p95 and the slowest response time per operation (`products.create`) when the run
   * ends. Workers save only operation names and milliseconds, in the run's private folder.
   * Defaults to `false`.
   */
  readonly latency?: boolean;
  /**
   * The `spectarum: requests` attachment: `maxBody` sets how many characters of each body it
   * shows (2000 by default), and `har: true` attaches the same masked requests as a HAR file too.
   */
  readonly requestLog?: RequestLogOptions;
}

/** The worker-scoped fixtures `test` adds: the Spectarum options and the worker's session. */
export interface SpectarumWorkerFixtures {
  /** Set by `spectarum()` in the Playwright config. */
  spectarum: SpectarumOptions | undefined;
  /** One per worker: its run context, shared records and provisioned users. */
  session: Session<RegisteredResources>;
  /** @internal The worker's session, or `undefined` when Spectarum is not configured. */
  _spectarumSession: Session<RegisteredResources> | undefined;
  /** @internal The worker's transport: records each test's requests, and with `traceRequests`, sends them through its `request`. */
  _spectarumTransport: SwitchingTransport;
}

/** The test-scoped fixtures `test` adds: the typed client and the helpers that make and clean up records. */
export interface SpectarumTestFixtures {
  /** This test's scope: everything it creates is deleted when the test ends. */
  scope: TestScope<RegisteredResources>;
  /** Typed clients, one per resource: `api.products.list()`. */
  api: TestScope<RegisteredResources>["api"];
  /** Creates a record and its dependencies, all deleted when the test ends. */
  create: TestScope<RegisteredResources>["create"];
  /** The payload `create` would send, with dependencies created. */
  build: TestScope<RegisteredResources>["build"];
  /** Picks a random existing record (seeded; never one a test created). */
  existing: TestScope<RegisteredResources>["existing"];
  /**
   * Acts as another user, as an action's tests do: `as(["products.view"])` for exactly those
   * permissions (add `{ user: "ben" }` for a second one with the same), `as("viewer")` for a persona, `as({ email, password })` to sign in.
   */
  as: TestScope<RegisteredResources>["as"];
  /** Calls an action: `call(publish, { id: product.id }, { expect: 200 })`. */
  call: TestScope<RegisteredResources>["call"];
  /** @internal Records this test's requests for its request log (and with `traceRequests`, its trace). */
  _spectarumRequest: undefined;
}

/**
 * Adds Spectarum to a Playwright config. It also fixes the run id in the main process, so every
 * worker shares it.
 *
 * @example
 * // playwright.config.ts
 * import { defineConfig } from "@playwright/test";
 * import { spectarum } from "@spectarum/playwright";
 * import config from "./spectarum.config";
 * import * as resources from "./resources";
 *
 * export default defineConfig(spectarum({ config, resources }), {
 *   testDir: "./tests",
 *   fullyParallel: true,
 * });
 */
export function spectarum(
  options: SpectarumOptions,
): PlaywrightTestConfig<object, Pick<SpectarumWorkerFixtures, "spectarum">> {
  // Playwright loads this file in every process, so each one reads the same .env files.
  if (options.envFiles !== false) loadEnv(options.envFiles === true ? {} : options.envFiles);
  // The run id for every worker; this process deletes the run's shared tokens on exit.
  startRun();
  seen.push(options.config);
  return { use: { spectarum: options } };
}

/** The configs this process's Playwright config gave `spectarum()`, one per project that has its own. */
const seen: SpectarumOptions["config"][] = [];

/** The config whose `suites` apply to a file's suites, declared before Playwright picks a project. */
export function registeredConfig(): SpectarumOptions["config"] | undefined {
  const last = seen.at(-1);
  const suites = JSON.stringify(last?.suites ?? {});
  if (seen.some((config) => JSON.stringify(config.suites ?? {}) !== suites)) {
    throw new TypeError(
      "Two projects of this Playwright config have different `suites` in their Spectarum configs, and a test file is read once for both. Give them the same `suites`, or say the checks in each crudSuite.",
    );
  }
  return last;
}

/**
 * Playwright's `test` with Spectarum's fixtures: `api`, `create`, `build`, `existing`,
 * `as`, `call`, `scope` and the worker's `session`.
 *
 * @example
 * test("an order reserves stock", async ({ api, create }) => {
 *   const product = await create(products, { stock: 5 });
 *   await api.orders.create({ productId: product.id, quantity: 2 }, { expect: 201 });
 * });
 */
export const test = base.extend<SpectarumTestFixtures, SpectarumWorkerFixtures>({
  spectarum: [undefined, { option: true, scope: "worker" }],

  _spectarumTransport: [
    async ({ playwright, spectarum }, use) => {
      if (!spectarum?.traceRequests) {
        // Node's fetch (or its http for `tls` and `proxy`): Playwright records every request
        // context it makes in the trace.
        await use(new SwitchingTransport(nodeTransport()));
        return;
      }
      const context = await playwright.request.newContext();
      await use(new SwitchingTransport(playwrightTransport(context)));
      await context.dispose();
    },
    { scope: "worker" },
  ],

  _spectarumSession: [
    async ({ spectarum, _spectarumTransport }, use, workerInfo) => {
      if (!spectarum) {
        // Form suites run without the API; everything else asks for `session`, which says why not.
        await use(undefined);
        return;
      }
      // workerIndex, not parallelIndex: a worker Playwright restarts after a failure gets the
      // same parallelIndex, and would hand out the unique values its predecessor already used.
      const config = withInstalledData(resolveConfig(spectarum.config), spectarum.config);
      // The browser's app is as much a target as the API: the same guard holds for it.
      const baseURL = workerInfo.project.use.baseURL;
      const refused = baseURL ? hostProblem(baseURL, config.allowedHosts) : undefined;
      if (refused) throw new Error(`Playwright's baseURL: ${refused}.`);
      const run = createRunContext({ workerIndex: workerInfo.workerIndex });
      const session = createSession(config, spectarum.resources as RegisteredResources, {
        transport: _spectarumTransport,
        run,
        // Logins with `share: "run"` log in once for every worker of the run.
        tokens: fileTokenStore({ runId: run.runId }),
        ...(spectarum.validate !== undefined && { validate: spectarum.validate }),
      });
      await use(session);
      const report = await session.close();
      if (spectarum.latency) await saveLatency(session.latency.samples, run.runId);
      if (!report.ok) {
        console.warn(`Spectarum worker ${workerInfo.workerIndex} cleanup:\n${String(report)}`);
      }
    },
    { scope: "worker" },
  ],

  session: [
    async ({ _spectarumSession }, use) => {
      if (!_spectarumSession) {
        throw new Error(
          "Spectarum is not configured. In playwright.config.ts: defineConfig(spectarum({ config, resources }), { … }).",
        );
      }
      await use(_spectarumSession);
    },
    { scope: "worker" },
  ],

  _spectarumRequest: [
    async (
      { request, _spectarumTransport, _spectarumSession, spectarum, trace },
      use,
      testInfo,
    ) => {
      const problem = requestLogProblem(spectarum?.requestLog);
      if (problem) throw new Error(`Spectarum options: ${problem}.`);
      const log: RecordedExchange[] = [];
      const release = _spectarumTransport.use({
        ...(spectarum?.traceRequests && { via: playwrightTransport(request) }),
        log,
      });
      await use(undefined);
      release();
      const failed = testInfo.status !== testInfo.expectedStatus;
      const mode = typeof trace === "string" ? trace : trace.mode;
      if (_spectarumSession && log.length > 0 && (failed || mode === "on")) {
        const { redactor } = _spectarumSession.config;
        const maxBody = spectarum?.requestLog?.maxBody ?? MAX_BODY;
        await testInfo.attach("spectarum: requests", {
          body: requestLog(log, redactor, maxBody),
          contentType: "text/plain",
        });
        if (spectarum?.requestLog?.har) {
          await testInfo.attach("spectarum: requests.har", {
            body: requestHar(log, redactor, maxBody),
            contentType: "application/json",
          });
        }
      }
    },
    { auto: true },
  ],

  scope: async ({ session, spectarum, _spectarumRequest }, use, testInfo) => {
    void _spectarumRequest;
    const scope = session.test({ id: testInfo.titlePath.join(" › ") });
    await use(scope);
    const failed = testInfo.status !== testInfo.expectedStatus;
    const replay = scope.describeReplay();
    if (failed && replay) annotate(testInfo, "replay", replay);
    const report = await scope.close();
    if (!report.ok) {
      annotate(testInfo, "cleanup", String(report));
      if (spectarum?.strictCleanup && !failed) throw new Error(String(report));
    }
  },

  api: async ({ scope }, use) => use(scope.api),
  create: async ({ scope }, use) => use((resource, overrides) => scope.create(resource, overrides)),
  build: async ({ scope }, use) =>
    use((resource, overrides, options) => scope.build(resource, overrides, options)),
  existing: async ({ scope }, use) => use((resource, options) => scope.existing(resource, options)),
  as: async ({ scope }, use) =>
    use(((who: never, options: never) =>
      scope.as(who, options)) as TestScope<RegisteredResources>["as"]),
  call: async ({ scope }, use) => use(scope.call),
});

export { expect } from "@playwright/test";

/** Adds a note to the test's report. */
export function annotate(testInfo: TestInfo, type: string, description: string): void {
  testInfo.annotations.push({ type: `spectarum: ${type}`, description });
}

/**
 * The config, with generated data on when it says nothing about `data`: `schemaData()` from
 * `@spectarum/data`, loaded the first time a payload is generated, if it is installed.
 * `data: false` keeps it off.
 */
function withInstalledData(resolved: ResolvedConfig, config: SpectarumConfig): ResolvedConfig {
  if (config.data !== undefined) return resolved;
  return { ...resolved, data: installedData(() => import("@spectarum/data")) };
}
