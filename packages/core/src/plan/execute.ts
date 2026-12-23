import { createAssert } from "../assert/assert.js";
import type { Resource } from "../resources/resource.js";
import { createRunContext, type RunContext } from "../run/run-context.js";
import { type DependencyPick, describeReplay, type GeneratedData } from "../session/factory.js";
import { CleanupError, type CleanupReport } from "../session/ledger.js";
import type { Session } from "../session/session.js";
import {
  type CaseContext,
  type PlanFilter,
  type PlanNode,
  type PlannedCase,
  planCases,
  type RunnerFixtures,
} from "./plan.js";

type Resources = Readonly<Record<string, Resource>>;

/** What `executeCase` takes: how to run steps, the runner's fixtures, and cleanup's strictness. */
export interface ExecuteOptions {
  /**
   * Runs a step. Runner adapters pass their own (Playwright's `test.step`) so steps show in
   * reports; by default the step just runs and is recorded in the result.
   */
  readonly step?: <T>(title: string, body: () => Promise<T>) => Promise<T>;
  /** Fail a case whose cleanup left records behind. Defaults to `false`: they are reported. */
  readonly strictCleanup?: boolean;
  /** What the runner gives for cases' `needs`; a case needing anything missing is skipped. */
  readonly fixtures?: Partial<RunnerFixtures>;
  /** The run context when there is no session. Defaults to a new one for worker 0. */
  readonly run?: RunContext;
}

const NO_SESSION =
  "This case uses the API, but Spectarum is not configured for it: give the runner a config and resources (spectarum({ config, resources }) in playwright.config.ts).";

/** One step of a case, as it ran. */
export interface StepResult {
  /** The step's title: `create products`. */
  readonly title: string;
  /** Whether the step passed. */
  readonly status: "passed" | "failed";
  /** How long it took, in milliseconds. */
  readonly durationMs: number;
}

/** What running one case did: its outcome, steps, data and cleanup. */
export interface CaseResult {
  /** The case's id: `products/create/rejects-missing-name`. */
  readonly id: string;
  /** Suite titles, then the case title. */
  readonly titlePath: readonly string[];
  /** Whether it passed, failed or was skipped. */
  readonly status: "passed" | "failed" | "skipped";
  /** Why it failed; its message names any existing records the case picked. */
  readonly error?: unknown;
  /** Why it was skipped. */
  readonly skipReason?: string;
  /** What the case's cleanup did; empty for skipped cases. */
  readonly cleanup?: CleanupReport;
  /** The existing records its dependencies picked. */
  readonly picks: readonly DependencyPick[];
  /** Payloads the config's `data` generated; also named in the error message. */
  readonly generated: readonly GeneratedData[];
  /** Its steps, in order. */
  readonly steps: readonly StepResult[];
  /** How long it took, in milliseconds. */
  readonly durationMs: number;
}

/**
 * Runs one planned case in a fresh test scope of `session`: its body, then any soft assertion
 * failures, then cleanup (always, even after a failure). Never throws; read `status`.
 *
 * Without a session, a case that never calls the API (a form filled in the browser, say) still
 * runs; one that does fails, saying Spectarum is not configured. A case that `needs` something
 * `options.fixtures` lacks is skipped.
 */
export async function executeCase<TResources extends Resources>(
  planned: PlannedCase<TResources>,
  session: Session<TResources> | undefined,
  options: ExecuteOptions = {},
): Promise<CaseResult> {
  const base = { id: planned.id, titlePath: planned.titlePath };
  const missing = (planned.needs ?? []).filter(
    (name) => (options.fixtures as Record<string, unknown> | undefined)?.[name] === undefined,
  );
  if (planned.status === "skip" || missing.length > 0) {
    const reason =
      planned.status === "skip"
        ? planned.skipReason
        : `needs ${missing.join(" and ")}, which this runner does not give`;
    return {
      ...base,
      status: "skipped",
      ...(reason && { skipReason: reason }),
      picks: [],
      generated: [],
      steps: [],
      durationMs: 0,
    };
  }

  const started = performance.now();
  const scope = session?.test({ id: planned.id });
  const assert = createAssert({
    ...(session && { redactor: session.config.redactor }),
    ...(session?.config.assert?.lenient !== undefined && {
      lenient: session.config.assert.lenient,
    }),
    title: planned.titlePath.join(" › "),
  });
  const steps: StepResult[] = [];
  const runStep = options.step ?? ((_title, body) => body());
  const fail = (): never => {
    throw new Error(NO_SESSION);
  };

  const context: CaseContext<TResources> = {
    api: scope?.api ?? (new Proxy({}, { get: fail }) as CaseContext<TResources>["api"]),
    run: scope?.run ?? options.run ?? createRunContext(),
    headers: (headers) => (scope ? scope.headers(headers) : fail()),
    assert,
    create: (resource, overrides) => (scope ? scope.create(resource, overrides) : fail()),
    build: (resource, overrides, options) =>
      scope ? scope.build(resource, overrides, options) : fail(),
    existing: (resource, options) => (scope ? scope.existing(resource, options) : fail()),
    find: (resource, where, options) => (scope ? scope.find(resource, where, options) : fail()),
    client: (resource, params) => (scope ? scope.client(resource, params) : fail()),
    as: ((who: unknown, options: unknown) =>
      scope ? scope.as(who as never, options as never) : fail()) as CaseContext<TResources>["as"],
    call: ((action: never, input: never, options: never) =>
      scope ? scope.call(action, input, options) : fail()) as CaseContext<TResources>["call"],
    generate: (schema, name) => (scope ? scope.generate(schema, name) : fail()),
    allPermissions: () => (scope ? scope.allPermissions() : fail()),
    cleanup: (entry) => (scope ? scope.cleanup(entry) : fail()),
    http: (platform) => (scope ? scope.api.platform(platform) : fail()),
    fixtures: options.fixtures ?? {},
    step: (title, body) =>
      runStep(title, async () => {
        const at = performance.now();
        try {
          const value = await body();
          steps.push({ title, status: "passed", durationMs: elapsed(at) });
          return value;
        } catch (error) {
          steps.push({ title, status: "failed", durationMs: elapsed(at) });
          throw error;
        }
      }),
  };

  let error: unknown;
  try {
    await planned.body(context);
    assert.flush();
  } catch (caught) {
    error = caught;
  }

  const cleanup = await scope?.close();
  if (error === undefined && options.strictCleanup && cleanup && !cleanup.ok)
    error = new CleanupError(cleanup);
  const picks = scope?.picks ?? [];
  const generated = scope?.generated ?? [];
  if (error instanceof Error && session) {
    const replay = describeReplay(session.run.seed, generated, picks);
    if (replay) error.message += `\n\n${replay}`;
  }

  return {
    ...base,
    status: error === undefined ? "passed" : "failed",
    ...(error !== undefined && { error }),
    ...(cleanup && { cleanup }),
    picks,
    generated,
    steps,
    durationMs: elapsed(started),
  };
}

/**
 * Runs every case of a plan one after another in `session`, e.g. in a plain script or a unit
 * test. Runner adapters use `executeCase` per test instead.
 */
export async function runPlan<TResources extends Resources>(
  nodes: PlanNode<TResources> | readonly PlanNode<TResources>[],
  session: Session<TResources>,
  options: ExecuteOptions & PlanFilter = {},
): Promise<CaseResult[]> {
  const results: CaseResult[] = [];
  for (const planned of planCases(nodes, options)) {
    results.push(await executeCase(planned, session, options));
  }
  return results;
}

function elapsed(since: number): number {
  return Math.round(performance.now() - since);
}
