import type { ResolvedConfig } from "../config/config.js";
import type { AuthStrategy } from "../http/auth.js";
import type { HttpClient } from "../http/client.js";
import type { Transport } from "../http/transport.js";
import type { CreateInputOf, RecordId } from "../resources/client.js";
import type { PathParamValue } from "../resources/path.js";
import type { DependsOn, Operation, Resource, ResourceDefinition } from "../resources/resource.js";
import { type RunContext, SEED_ENV } from "../run/run-context.js";
import type { Secret } from "../secrets/secret.js";
import type { RecordFactory } from "./factory.js";
import type { LatencyRecorder } from "./latency.js";
import type { CleanupLedger } from "./ledger.js";

export type AnyRecord = Record<string, unknown>;

/** Fields to set on top of the sample; a dependency field given here is not created. */
export type Overrides<TDef extends ResourceDefinition> = Partial<CreateInputOf<TDef>> & AnyRecord;

export type { DependsOn } from "../resources/resource.js";

/** What `build` takes: the operation, and dependencies for this payload only. */
export interface BuildOptions {
  /**
   * The operation the payload is for, whose own `dependsOn` and body are used. Default
   * `"create"`.
   */
  readonly operation?: Operation | "action";
  /**
   * Added on top of the resource's and the operation's `dependsOn` for this payload only, e.g.
   * a case that needs a different parent: `{ dependsOn: { categoryId: categories.existing() } }`.
   * `false` drops a key. Several layers (a suite's, then a case's) go in a list, the last winning.
   */
  readonly dependsOn?: DependsOn | readonly (DependsOn | undefined)[];
  /** Only the path parameters of a nested resource: no body, nothing else created. */
  readonly paramsOnly?: boolean;
}

/** A create payload with its dependencies resolved. */
export interface Built<TDef extends ResourceDefinition> {
  /** The request body: sample, then dependency ids, then overrides. */
  readonly body: CreateInputOf<TDef> & AnyRecord;
  /** Path parameters filled by dependencies, e.g. `{ orderId: 7 }`. */
  readonly params: Readonly<Record<string, PathParamValue>>;
  /**
   * The record each `dependsOn` field got, by field: `{ categoryId: { resource: categories, id: 12 } }`.
   * Fields an override set, and those a `dependsOn` function fills, are not listed.
   */
  readonly dependencies: Readonly<Record<string, BuiltDependency>>;
}

/** A record a dependency created, picked or shared. */
export interface BuiltDependency {
  /** The resource of the record. */
  readonly resource: Resource;
  /** The record's id. */
  readonly id: RecordId;
}

/** An existing record a dependency picked; shown when a test fails so the pick can be replayed. */
export interface DependencyPick {
  /** The field that needed it, e.g. `products.categoryId`. */
  readonly field: string;
  /** The resource picked from. */
  readonly resource: string;
  /** The picked record's id. */
  readonly id: RecordId;
  /** 1-based position among the records that matched. */
  readonly position: number;
  /** How many records matched. */
  readonly of: number;
  /** The run seed the pick was made with. */
  readonly seed: number;
}

/** `products.categoryId: picked categories 12 (3 of 40), seed 81723` */
export function describePick(pick: DependencyPick): string {
  return `${pick.field}: picked ${pick.resource} ${pick.id} (${pick.position} of ${pick.of}), seed ${pick.seed}`;
}

/** A payload the config's `data` source generated, for failure reports. */
export interface GeneratedData {
  /** e.g. `products`, or `products.categoryId` for a dependency. */
  readonly field: string;
  /** The resource it was generated for. */
  readonly resource: string;
  /** The seed it was generated from: the run seed, the test, and the field. */
  readonly seed: string;
}

/**
 * What a failed test needs to be replayed, or `""` when it used nothing random:
 *
 * ```
 * Replay with SPECTARUM_SEED=81723:
 *   - products: generated
 *   - products.categoryId: picked categories 12 (3 of 40), seed 81723
 * ```
 */
export function describeReplay(
  seed: number,
  generated: readonly GeneratedData[],
  picks: readonly DependencyPick[],
): string {
  if (generated.length === 0 && picks.length === 0) return "";
  const lines = [
    ...generated.map((data) =>
      data.field === data.resource
        ? `${data.field}: generated`
        : `${data.field}: generated ${data.resource}`,
    ),
    ...picks.map(describePick),
  ];
  return `Replay with ${SEED_ENV}=${seed}:\n${lines.map((line) => `  - ${line}`).join("\n")}`;
}

/** Thrown when a dependency cannot be resolved or created; names the chain that needed it. */
export class DependencyError extends Error {
  /** Always `"DependencyError"`. */
  override readonly name = "DependencyError";
  constructor(
    message: string,
    /** e.g. `["products.categoryId", "categories.parentId"]`. */
    readonly chain: readonly string[],
    options?: { cause?: unknown },
  ) {
    super(message, options);
  }
}

export interface FactoryOptions {
  readonly config: ResolvedConfig;
  readonly transport: Transport | undefined;
  readonly validate: boolean | undefined;
  readonly ledger: CleanupLedger;
  readonly run: RunContext;
  /** Report names, e.g. the session's keys; others are named after their path. */
  readonly names: ReadonlyMap<Resource, string>;
  /** Where `shared()` dependencies come from. Omitted for the worker's own factory. */
  readonly worker?: RecordFactory;
  /** Credentials per platform instead of the config's (a provisioned user's). */
  readonly auth?: Readonly<Record<string, AuthStrategy>>;
  /** Deletes tracked records with other credentials (the config's). */
  readonly cleanupWith?: (platform: string) => HttpClient;
  /** Where generated data starts from: the run seed and the test. */
  readonly seed: string;
  /** Headers the test's requests send after the platform's; see `TestScope.headers`. */
  readonly headers?: Readonly<Record<string, string | Secret>>;
  /** Records how long each operation's requests take. */
  readonly latency?: LatencyRecorder;
}
