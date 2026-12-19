/** How long one request took, under the operation that sent it: `products.create`. */
export interface LatencySample {
  /** The operation that sent it: `products.create`. */
  readonly operation: string;
  /** How long it took, in milliseconds. */
  readonly ms: number;
}

/** One operation's response times, in milliseconds. */
export interface LatencyRow {
  /** The operation: `products.create`. */
  readonly operation: string;
  /** How many requests it sent. */
  readonly count: number;
  /** The median response time. */
  readonly p50: number;
  /** The time 95% of responses were within. */
  readonly p95: number;
  /** The slowest response. */
  readonly max: number;
}

/**
 * Collects how long each operation's requests take (the request alone: no sign-in, no retries),
 * for a summary of p50 and p95 per operation. Sessions keep one: `session.latency`.
 */
export class LatencyRecorder {
  readonly #samples: LatencySample[] = [];

  /** Records one request's time; a negative or non-finite time is ignored. */
  record(operation: string, ms: number): void {
    if (Number.isFinite(ms) && ms >= 0) this.#samples.push({ operation, ms });
  }

  /** Every time recorded, in order. */
  get samples(): readonly LatencySample[] {
    return this.#samples;
  }

  /** Each operation's count, p50, p95 and slowest time. */
  summary(): LatencyRow[] {
    return latencySummary(this.#samples);
  }
}

/** p50, p95 and the slowest per operation, slowest p95 first. Percentiles are nearest-rank. */
export function latencySummary(samples: readonly LatencySample[]): LatencyRow[] {
  const by = new Map<string, number[]>();
  for (const { operation, ms } of samples) {
    const list = by.get(operation) ?? [];
    list.push(ms);
    by.set(operation, list);
  }
  return [...by.entries()]
    .map(([operation, times]) => {
      const sorted = [...times].sort((a, b) => a - b);
      return {
        operation,
        count: sorted.length,
        p50: percentile(sorted, 50),
        p95: percentile(sorted, 95),
        max: sorted.at(-1) ?? 0,
      };
    })
    .sort((a, b) => b.p95 - a.p95 || a.operation.localeCompare(b.operation));
}

/** The nearest-rank percentile of sorted values. */
export function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return 0;
  const rank = Math.ceil((p / 100) * sorted.length);
  return sorted[Math.min(sorted.length, Math.max(rank, 1)) - 1] ?? 0;
}

/**
 * The summary as a table:
 *
 * ```
 * operation          count  p50 ms  p95 ms  max ms
 * products.create       42      88     240     310
 * ```
 */
export function formatLatency(rows: readonly LatencyRow[]): string {
  const header = ["operation", "count", "p50 ms", "p95 ms", "max ms"];
  const cells = rows.map((row) => [
    row.operation,
    String(row.count),
    String(row.p50),
    String(row.p95),
    String(row.max),
  ]);
  const widths = header.map((title, i) =>
    Math.max(title.length, ...cells.map((line) => (line[i] ?? "").length)),
  );
  const line = (values: readonly string[]) =>
    values
      .map((value, i) => (i === 0 ? value.padEnd(widths[i] ?? 0) : value.padStart(widths[i] ?? 0)))
      .join("  ")
      .trimEnd();
  return [line(header), ...cells.map(line)].join("\n");
}
