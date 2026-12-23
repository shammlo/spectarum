import type { ResolvedConfig } from "../config/config.js";
import type { Transport } from "../http/transport.js";
import { createClient } from "../resources/client.js";
import { pagingOf } from "../resources/pagination.js";
import { hasOperation, type Resource } from "../resources/resource.js";
import { isSpectarumValue, runStartedAt } from "../run/run-context.js";
import { CleanupLedger, type CleanupResult } from "./ledger.js";

/** What `sweep` takes: which runs' records to remove, and whether to remove them at all. */
export interface SweepOptions {
  /** Only records a given run made; by default, any run's. */
  readonly runId?: string;
  /**
   * Only records from runs that started at least this long ago, in milliseconds
   * (`olderThan: 3_600_000` for an hour): a run still going on a shared API keeps its records.
   * A record whose run id carries no time (`SPECTARUM_RUN_ID` set by hand) is left alone.
   */
  readonly olderThan?: number;
  /** Find and report the records, removing nothing. */
  readonly dryRun?: boolean;
  /** The most pages read per resource. Defaults to 50. */
  readonly maxPages?: number;
  /**
   * Records to leave alone, e.g. ones an earlier cleanup already deactivated:
   * `skip: (resource, row) => resource === "users" && row.status === "inactive"`.
   */
  readonly skip?: (resource: string, row: Readonly<Record<string, unknown>>) => boolean;
  /** Sends the requests. Defaults to `fetchTransport()`. */
  readonly transport?: Transport;
}

/** A test record `sweep` found. */
export interface SweepFound {
  /** Its resource. */
  readonly resource: string;
  /** Its id. */
  readonly id: string | number;
  /** The value that marks it as a test record: `sp-12z03-w0-7-lamp`. */
  readonly marked: string;
}

/** What `sweep` found and did. */
export interface SweepReport {
  /** Every test record found. */
  readonly found: readonly SweepFound[];
  /** What removing them did; empty for a dry run. */
  readonly results: readonly CleanupResult[];
  /** Resources not looked at, and why: no list, no way to remove, or kept by `cleanup: false`. */
  readonly skipped: readonly { readonly resource: string; readonly reason: string }[];
  /**
   * Resources not read to the end, and why: a page that failed, or `maxPages` reached. Records
   * may remain there, so `ok` is false.
   */
  readonly unread: readonly { readonly resource: string; readonly reason: string }[];
  /** False when a record was left behind or a resource was not read to the end. */
  readonly ok: boolean;
}

const PAGE_SIZE = 100;

/**
 * Finds the records earlier runs left behind (a run stopped before its cleanup, a crash) and
 * removes each the way its resource does: `delete`, or its own `cleanup` (deactivate, archive).
 * A record is a test record when one of its values is a `unique()` value. Reads each resource's
 * table, else its list, a page at a time.
 *
 * @example
 * const report = await sweep(resolveConfig(config), resources, { dryRun: true });
 */
export async function sweep(
  config: ResolvedConfig,
  resources: Readonly<Record<string, Resource>>,
  options: SweepOptions = {},
): Promise<SweepReport> {
  const ledger = new CleanupLedger();
  const api = createClient(config, resources, {
    ledger,
    ...(options.transport && { transport: options.transport }),
  }) as unknown as Record<string, SweepClient>;
  const found: SweepFound[] = [];
  const skipped: { resource: string; reason: string }[] = [];
  const unread: { resource: string; reason: string }[] = [];
  for (const [key, resource] of Object.entries(resources)) {
    const reason = whyNot(resource);
    if (reason) {
      skipped.push({ resource: key, reason });
      continue;
    }
    const from = hasOperation(resource, "table") ? "table" : "list";
    const client = api[key] as SweepClient;
    const { rows, problem } = await rowsOf(resource, from, client, options.maxPages ?? 50);
    if (problem) unread.push({ resource: key, reason: problem });
    for (const row of rows) {
      const marked = markedValue(row, options.runId);
      const id = (row as Record<string, unknown>)[resource.idField ?? "id"];
      if (marked === undefined || (typeof id !== "string" && typeof id !== "number")) continue;
      if (options.olderThan !== undefined) {
        const started = runStartedAt(marked);
        if (started === undefined || Date.now() - started < options.olderThan) continue;
      }
      if (options.skip?.(key, row as Record<string, unknown>)) continue;
      found.push({ resource: key, id, marked });
      if (!options.dryRun) client.adopt(id, row);
    }
  }
  const results = options.dryRun ? [] : (await ledger.flush()).results;
  return {
    found,
    results,
    skipped,
    unread,
    ok: unread.length === 0 && results.every((result) => result.outcome !== "left-behind"),
  };
}

type SweepPage = { ok: boolean; status: number; body: unknown; raw: unknown };
type SweepQuery = Record<string, string | number | boolean>;

interface SweepClient {
  table?(options?: { query?: SweepQuery }): Promise<SweepPage>;
  list?(options?: { query?: SweepQuery }): Promise<SweepPage>;
  adopt(id: string | number, record?: unknown): void;
}

function whyNot(resource: Resource): string | undefined {
  if (/:\w/.test(resource.path)) return "its path needs parameters";
  if (!hasOperation(resource, "table") && !hasOperation(resource, "list")) return "no list";
  if (resource.cleanup === false) return "cleanup: false keeps its records";
  if (!resource.cleanup && !hasOperation(resource, "delete")) return "no delete and no cleanup";
  return undefined;
}

/**
 * Every row of a resource's table or list. A paginated one is read page after page until a page
 * is not there (404), comes back empty, the same as the one before (an API that ignores the page
 * parameter), or says it is the last (no next cursor or link): never by a short page, since an API may cap the page
 * size below what was asked.
 */
async function rowsOf(
  resource: Resource,
  from: "table" | "list",
  client: SweepClient,
  maxPages: number,
): Promise<{ rows: unknown[]; problem?: string }> {
  const read = client[from] as NonNullable<SweepClient["table"]>;
  const stated = resource.operations[from]?.options;
  const paging = pagingOf(stated?.pagination, stated?.params);
  if (!paging) {
    const response = await read();
    return response.ok
      ? { rows: asRows(response.body) }
      : { rows: [], problem: `its ${from} answered ${response.status}` };
  }
  const rows: unknown[] = [];
  let previous: string | undefined;
  let query: SweepQuery | undefined = paging.first(PAGE_SIZE);
  for (let n = 1; n <= maxPages && query; n++) {
    const response = await read({ query });
    // Past the last page, many APIs answer 404 (Django REST Framework's "Invalid page"), not [].
    if (n > 1 && response.status === 404) return { rows };
    if (!response.ok)
      return { rows, problem: `page ${n} of its ${from} answered ${response.status}` };
    const got = asRows(response.body);
    const seen = JSON.stringify(got);
    if (got.length === 0 || seen === previous) return { rows };
    previous = seen;
    rows.push(...got);
    // A cursor or a next link says where the next page is, and that there is none at the end.
    query = paging.after(query, response.raw);
    if (!query) return { rows };
  }
  return { rows, problem: `stopped after maxPages (${maxPages}) pages; more may remain` };
}

function asRows(body: unknown): unknown[] {
  return Array.isArray(body) ? body : [];
}

/** The first `unique()` value in a record, looking into nested objects and lists. */
function markedValue(value: unknown, runId: string | undefined, depth = 0): string | undefined {
  if (typeof value === "string") return isSpectarumValue(value, runId) ? value : undefined;
  if (depth > 3 || value === null || typeof value !== "object") return undefined;
  for (const inner of Object.values(value)) {
    const marked = markedValue(inner, runId, depth + 1);
    if (marked !== undefined) return marked;
  }
  return undefined;
}
