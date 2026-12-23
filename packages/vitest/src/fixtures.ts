import {
  createSession,
  type RegisteredResources,
  type ResolvedConfig,
  type Resource,
  resolveConfig,
  type Session,
  type SpectarumConfig,
  type TestScope,
  type Transport,
} from "@spectarum/core";
import { closeOpened, createRunContext, installedData } from "@spectarum/core/internal";
import { saveLatency } from "@spectarum/core/internal/node";
import { fileTokenStore, type LoadEnvOptions, loadEnv, nodeTransport } from "@spectarum/core/node";
import { test as base, type TestAPI } from "vitest";

type Resources = Readonly<Record<string, Resource>>;

/** What `configure()` takes. */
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
   * Defaults to `nodeTransport()`: fetch, and Node's own HTTP for platforms with `tls` or `proxy`.
   * Pass one built on an in-process app to test without a server.
   */
  readonly transport?: Transport;
  /**
   * Print p50, p95 and the slowest response time per operation (`products.create`) when the run
   * ends. Workers save only operation names and milliseconds, in the run's private folder.
   * Defaults to `false`.
   */
  readonly latency?: boolean;
}

let configured: SpectarumOptions | undefined;

/**
 * Tells Spectarum your config and resources. Call it in the setup file that `spectarum()` adds
 * to `vitest.config.ts`, so it runs in every worker before your tests.
 *
 * @example
 * // spectarum.setup.ts
 * import { configure } from "@spectarum/vitest";
 * import * as resources from "./resources/index.js";
 * import config from "./spectarum.config.js";
 *
 * configure({ config, resources });
 */
export function configure(options: SpectarumOptions): void {
  // The setup file runs in every worker, before the config is read.
  if (options.envFiles !== false) loadEnv(options.envFiles === true ? {} : options.envFiles);
  configured = options;
}

/** The config, or `undefined` before `configure()`: a file of form suites needs none. */
export function configuredConfig(): SpectarumOptions["config"] | undefined {
  return configured?.config;
}

/** The options `configure()` received, or `undefined` before it. */
export function configuredOptions(): SpectarumOptions | undefined {
  return configured;
}

/** The options `configure()` received. */
export function options(): SpectarumOptions {
  if (!configured) {
    throw new Error(
      'Spectarum is not configured. Call configure({ config, resources }) in a setup file and add it with spectarum("./spectarum.setup.ts") in vitest.config.ts.',
    );
  }
  return configured;
}

/** The fixtures `test` adds once per test file: the session. */
export interface SpectarumWorkerFixtures {
  /** One per test file: its run context, shared records and provisioned users. */
  session: Session<RegisteredResources>;
  /** @internal The file's session, or `undefined` when Spectarum is not configured. */
  _session: Session<RegisteredResources> | undefined;
  /** @internal Closes what the file's tests opened and share, such as an app on a device. */
  _opened: undefined;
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
}

/**
 * Vitest's `test` with Spectarum's fixtures: `api`, `create`, `build`, `existing`, `as`,
 * `call`, `scope` and the file's `session`.
 *
 * @example
 * test("an order reserves stock", async ({ api, create }) => {
 *   const product = await create(products, { stock: 5 });
 *   await api.orders.create({ items: [{ productId: product.id, quantity: 2 }] }, { expect: 201 });
 * });
 */
export const test: TestAPI<SpectarumTestFixtures & SpectarumWorkerFixtures> = base
  .extend<SpectarumWorkerFixtures>({
    _opened: [
      // biome-ignore lint/correctness/noEmptyPattern: Vitest reads fixture dependencies from the pattern.
      async ({}, use) => {
        await use(undefined);
        await closeOpened();
      },
      { scope: "file", auto: true },
    ],
    _session: [
      // biome-ignore lint/correctness/noEmptyPattern: Vitest reads fixture dependencies from the pattern.
      async ({}, use) => {
        if (!configured) {
          // Nothing calls the API; what a case reads itself, such as credentials, may be in .env.
          loadEnv();
          await use(undefined);
          return;
        }
        const { config, resources, transport, validate, latency } = options();
        const run = createRunContext({ workerIndex: workerIndex() });
        const session = createSession(
          withInstalledData(resolveConfig(config), config),
          resources as RegisteredResources,
          {
            run,
            // Logins with `share: "run"` log in once for every worker and file of the run.
            tokens: fileTokenStore({ runId: run.runId }),
            transport: transport ?? nodeTransport(),
            ...(validate !== undefined && { validate }),
          },
        );
        await use(session);
        const report = await session.close();
        if (latency) await saveLatency(session.latency.samples, run.runId);
        if (!report.ok) console.warn(`Spectarum worker cleanup:\n${String(report)}`);
      },
      // Per file: Vitest awaits file teardown before the run ends, but not worker teardown,
      // so a worker session could still be deleting records when the API goes away.
      { scope: "file" },
    ],
    session: [
      async ({ _session }, use) => {
        options(); // says how to configure it
        await use(_session as Session<RegisteredResources>);
      },
      { scope: "file" },
    ],
  })
  .extend<SpectarumTestFixtures>({
    scope: async ({ session, onTestFailed, annotate, task }, use) => {
      const scope = session.test({ id: task.fullName });
      onTestFailed(async () => {
        const replay = scope.describeReplay();
        if (replay) await annotate(replay, "spectarum: replay");
      });
      await use(scope);
      const report = await scope.close();
      if (!report.ok) {
        await annotate(String(report), "spectarum: cleanup");
        if (options().strictCleanup) throw new Error(String(report));
      }
    },
    api: async ({ scope }, use) => use(scope.api),
    create: async ({ scope }, use) =>
      use((resource, overrides) => scope.create(resource, overrides)),
    build: async ({ scope }, use) =>
      use((resource, overrides, options) => scope.build(resource, overrides, options)),
    existing: async ({ scope }, use) =>
      use((resource, options) => scope.existing(resource, options)),
    as: async ({ scope }, use) =>
      use(((who: never, options: never) =>
        scope.as(who, options)) as TestScope<RegisteredResources>["as"]),
    call: async ({ scope }, use) => use(scope.call),
  });

export { expect } from "vitest";

/**
 * Vitest's worker id (1-based, a new one for each process) as Spectarum's 0-based worker index.
 * Files sharing a process (`isolate: false`) share the index, and `unique()` keeps counting.
 */
function workerIndex(): number {
  const id = Number(process.env.VITEST_WORKER_ID ?? 1);
  return Number.isInteger(id) && id > 0 ? id - 1 : 0;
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
