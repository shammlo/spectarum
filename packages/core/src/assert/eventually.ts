/** What `eventually` takes: how long to keep trying, and how often. */
export interface EventuallyOptions {
  /** How long to keep trying, in milliseconds. Defaults to 10 000. */
  readonly timeoutMs?: number;
  /** How long to wait between tries, in milliseconds. Defaults to 250. */
  readonly intervalMs?: number;
  /** What is being waited for, for the error: `"the export to finish"`. */
  readonly what?: string;
}

/** `eventually` ran out of time: `cause` is the last try's error. */
export class EventuallyError extends Error {
  /** Always `"EventuallyError"`. */
  override readonly name = "EventuallyError";
  constructor(
    message: string,
    /** How many times the check ran. */
    readonly tries: number,
    options?: { cause?: unknown },
  ) {
    super(message, options);
  }
}

/**
 * Runs `check` until it passes, for what an API finishes later: a job, an email, a search
 * index. A try passes when it neither throws nor returns `false`; its value is returned. Past
 * `timeoutMs`, throws an `EventuallyError` carrying the last try's error.
 *
 * @example
 * const done = await eventually(async () => {
 *   const job = await api.exports.retrieve(id, { expect: 200 });
 *   assert.equal(job.body.status, "done");
 *   return job.body;
 * }, { timeoutMs: 30_000, what: "the export to finish" });
 */
export async function eventually<T>(
  check: () => T | Promise<T>,
  options: EventuallyOptions = {},
): Promise<Exclude<T, false>> {
  const { timeoutMs = 10_000, intervalMs = 250, what = "the check to pass" } = options;
  const deadline = Date.now() + timeoutMs;
  let last: unknown;
  for (let tries = 1; ; tries++) {
    try {
      const value = await check();
      if (value !== false) return value as Exclude<T, false>;
      last = new Error("it returned false");
    } catch (error) {
      last = error;
    }
    if (Date.now() + intervalMs > deadline) {
      const reason = last instanceof Error ? last.message : String(last);
      throw new EventuallyError(
        `Waited ${timeoutMs} ms for ${what} (${tries} ${tries === 1 ? "try" : "tries"}); the last: ${reason}`,
        tries,
        { cause: last },
      );
    }
    await new Promise((done) => setTimeout(done, intervalMs));
  }
}
