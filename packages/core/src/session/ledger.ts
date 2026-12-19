import { statusLine } from "../assert/format.js";
import type { HttpResponse } from "../http/response.js";

/** Something to undo after a test: usually deleting a record it created. */
export interface CleanupEntry {
  /** How the record shows up in reports, e.g. `products 42`. */
  readonly label: string;
  /**
   * Deletes the record. Return the response so its status is judged; custom cleanup that
   * returns anything else counts as deleted unless it throws.
   */
  readonly remove: () => Promise<unknown>;
  /** Identifies the record so a test that deletes it itself can take it off the ledger. */
  readonly key?: string;
  /** Keep it: reported as `kept`, never removed (a resource with `cleanup: false`). */
  readonly keep?: boolean;
}

/**
 * - `deleted`: the API confirmed it (2xx).
 * - `already-gone`: the API answered 404 or 410, e.g. the test deleted it in another way.
 * - `left-behind`: anything else (403, 409, 422, 5xx, a network error). Reported, never ignored.
 * - `kept`: kept on purpose, by `cleanup: false` in the config or on its resource.
 */
export type CleanupOutcome = "deleted" | "already-gone" | "left-behind" | "kept";

/** What happened to one record at cleanup. */
export interface CleanupResult {
  /** Which record: `products 42`. */
  readonly label: string;
  /** Deleted, already gone, left behind, or kept. */
  readonly outcome: CleanupOutcome;
  /** The status the API answered, when it answered. */
  readonly status?: number;
  /** Why it was left behind. */
  readonly reason?: string;
}

/**
 * Everything a test or worker created, undone newest first so children go before their
 * parents. One ledger per scope: the session gives each test its own.
 */
export class CleanupLedger {
  readonly #entries: CleanupEntry[] = [];
  readonly #keep: boolean;
  readonly #concurrency: number;

  /**
   * `keep: true` removes nothing: every entry is reported as `kept` (`cleanup: false`).
   * `concurrency` removes that many at once, still starting newest first.
   */
  constructor(options: { readonly keep?: boolean; readonly concurrency?: number } = {}) {
    this.#keep = options.keep === true;
    this.#concurrency = Math.max(1, Math.floor(options.concurrency ?? 1));
  }

  /** Adds an entry; it runs at the next `flush()`. */
  add(entry: CleanupEntry): void {
    this.#entries.push(entry);
  }

  /** Takes a record off the ledger, e.g. after the test deleted it. Returns whether it was there. */
  forget(key: string): boolean {
    const index = this.#entries.findLastIndex((entry) => entry.key === key);
    if (index === -1) return false;
    this.#entries.splice(index, 1);
    return true;
  }

  /** Entries waiting to be cleaned up. */
  get size(): number {
    return this.#entries.length;
  }

  /**
   * Runs every entry newest first, one at a time, and reports the outcome of each. Never
   * throws: a failed cleanup is a `left-behind` result, and the rest still run.
   *
   * Entries left behind are tried again while the previous pass deleted something: newest
   * first is not always enough, e.g. a product moved to a category created after it blocks
   * that category's delete (409) until the product is gone.
   */
  async flush(): Promise<CleanupReport> {
    const entries = this.#entries.splice(0).reverse();
    const results: CleanupResult[] = new Array(entries.length);
    // Workers take entries in order, newest first; one at a time unless `concurrency` says more.
    // A parent removed beside its child may be refused (409): the passes below retry it.
    let next = 0;
    const worker = async () => {
      while (next < entries.length) {
        const index = next++;
        const entry = entries[index] as CleanupEntry;
        const keep = this.#keep || entry.keep === true;
        results[index] = keep ? { label: entry.label, outcome: "kept" } : await run(entry);
      }
    };
    await Promise.all(
      Array.from({ length: Math.min(this.#concurrency, entries.length) }, () => worker()),
    );

    let progressed = results.some((result) => result.outcome !== "left-behind");
    while (progressed) {
      progressed = false;
      for (const [index, entry] of entries.entries()) {
        if (results[index]?.outcome !== "left-behind") continue;
        const retried = await run(entry);
        if (retried.outcome === "left-behind") continue;
        results[index] = retried;
        progressed = true;
      }
    }
    return new CleanupReport(results);
  }
}

async function run(entry: CleanupEntry): Promise<CleanupResult> {
  const { label } = entry;
  let response: unknown;
  try {
    response = await entry.remove();
  } catch (error) {
    return {
      label,
      outcome: "left-behind",
      reason: error instanceof Error ? error.message : String(error),
    };
  }
  if (!isResponse(response)) return { label, outcome: "deleted" };
  const { status } = response;
  if (response.ok) return { label, outcome: "deleted", status };
  if (status === 404 || status === 410) return { label, outcome: "already-gone", status };
  const reason = `${response.request.method} ${response.request.url} → ${statusLine(status)}${
    response.error?.message ? `: ${response.error.message}` : ""
  }`;
  return { label, outcome: "left-behind", status, reason };
}

function isResponse(value: unknown): value is HttpResponse {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as HttpResponse).status === "number" &&
    typeof (value as HttpResponse).request === "object"
  );
}

/** What a cleanup did. `ok` is false when anything was left behind. */
export class CleanupReport {
  constructor(
    /** What happened to each record, in the order they were removed. */
    readonly results: readonly CleanupResult[],
  ) {}

  /** Several reports as one, in order. */
  static merge(reports: readonly CleanupReport[]): CleanupReport {
    return new CleanupReport(reports.flatMap((report) => report.results));
  }

  /** `true` when nothing was left behind. */
  get ok(): boolean {
    return this.leftBehind.length === 0;
  }

  /** The records still in the API. */
  get leftBehind(): readonly CleanupResult[] {
    return this.results.filter((result) => result.outcome === "left-behind");
  }

  /** How many records had this outcome. */
  count(outcome: CleanupOutcome): number {
    return this.results.filter((result) => result.outcome === outcome).length;
  }

  /** `Cleanup: 3 deleted, 1 already gone, 1 left behind`, then one line per leftover. */
  toString(): string {
    const parts = [`${this.count("deleted")} deleted`];
    if (this.count("already-gone") > 0) parts.push(`${this.count("already-gone")} already gone`);
    if (this.count("kept") > 0) parts.push(`${this.count("kept")} kept`);
    if (!this.ok) parts.push(`${this.leftBehind.length} left behind`);
    const lines = this.leftBehind.map((result) => `  - ${result.label}: ${result.reason}`);
    return [`Cleanup: ${parts.join(", ")}`, ...lines].join("\n");
  }

  /** Throws `CleanupError` when anything was left behind. */
  assertClean(): void {
    if (!this.ok) throw new CleanupError(this);
  }
}

/** Records could not be cleaned up and are still in the API; `report` lists them. */
export class CleanupError extends Error {
  /** Always `"CleanupError"`. */
  override readonly name = "CleanupError";
  constructor(
    /** The cleanup, with the records left behind. */
    readonly report: CleanupReport,
  ) {
    super(
      `${report.leftBehind.length} record(s) could not be cleaned up and are still in the API.\n${report}`,
    );
  }
}
