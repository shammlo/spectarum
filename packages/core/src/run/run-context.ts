import { hostEnv } from "../util/host-env.js";

/**
 * Environment variable shared by every worker of a single test run. Set it yourself to share
 * one run across CI shards: letters, digits, `-`, `_` and `.`, starting with a letter or digit,
 * e.g. `SPECTARUM_RUN_ID=${{ github.run_id }}-${{ github.run_attempt }}`.
 */
export const RUN_ID_ENV = "SPECTARUM_RUN_ID";

/** Set to replay a run's random choices, e.g. which existing record a dependency picked. */
export const SEED_ENV = "SPECTARUM_SEED";

/** Prefix carried by every value Spectarum generates for unique fields. */
export const UNIQUE_PREFIX = "sp";

/** The run a test belongs to: its id, the worker, the seed, and unique values. */
export interface RunContext {
  /** Identifies the whole run; identical across all workers of that run. */
  readonly runId: string;
  /** Index of the worker process executing tests (0 when not parallel). */
  readonly workerIndex: number;
  /**
   * Seed for the run's random choices. Derived from the run id (so every worker agrees), or
   * taken from `SPECTARUM_SEED` to replay a failed run.
   */
  readonly seed: number;
  /**
   * Returns a value that is unique across the run, across workers and across
   * calls: `sp-<runId>-w<worker>-<n>[-label]`. The run id is spelled in lower-case letters and
   * digits, with `z` codes for `-`, `_`, `.`, capitals and `z` itself (`12-3` gives
   * `sp-12z03-w0-1`), so two run ids never give the same values. Use it for fields with unique
   * constraints so parallel workers never collide, and so records created by a
   * run can be traced (and swept) by prefix.
   */
  unique(label?: string): string;
}

/** What `createRunContext` takes. */
export interface RunContextOptions {
  /** The run's id. Defaults to `SPECTARUM_RUN_ID`, else a new one. */
  runId?: string;
  /** The worker's index. Defaults to 0. */
  workerIndex?: number;
  /** Defaults to `SPECTARUM_SEED`, then a value derived from the run id. */
  seed?: number;
  /** Environment to read/write the shared run id. Defaults to `process.env`. */
  env?: Record<string, string | undefined>;
}

/**
 * Returns the run id for the current run, creating it on first use.
 *
 * The id is stored in the environment so that worker processes spawned after
 * the first call (for example Playwright workers) inherit the same value.
 */
export function resolveRunId(env: Record<string, string | undefined> = hostEnv()): string {
  const existing = env[RUN_ID_ENV];
  if (existing) return assertRunId(existing, RUN_ID_ENV);
  const id = generateRunId();
  env[RUN_ID_ENV] = id;
  return id;
}

/**
 * What a run id may be: letters, digits, `-`, `_` and `.`, starting with a letter or digit. It
 * names a folder (`spectarum-<runId>` in the temp dir), so it can never hold a path.
 */
const RUN_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

/** Returns `runId` when it is a valid run id; throws a `TypeError` naming where it came from. */
export function assertRunId(runId: string, source = "run id"): string {
  if (typeof runId !== "string" || !RUN_ID.test(runId)) {
    throw new TypeError(
      `Invalid ${source} "${runId}": use letters, digits, "-", "_" and ".", starting with a letter or digit.`,
    );
  }
  return runId;
}

/** How `runPart` spells the characters it codes, after a `z`. */
const RUN_CODES: Readonly<Record<string, string>> = { z: "z", "-": "0", _: "1", ".": "2" };

/**
 * The run id as it appears in unique values: lower-case letters and digits, which every field
 * that takes a unique value accepts, and which survive a generator upper-casing the value. Each
 * `-`, `_`, `.` and `z` is written `z` and a code, and a capital `zu` and its letter, so the
 * spelling stays unique: `12-3` gives `12z03` and `1-23` gives `1z023`, not both `123`.
 */
function runPart(runId: string): string {
  return runId.replace(/[^a-y0-9]/g, (char) => `z${RUN_CODES[char] ?? `u${char.toLowerCase()}`}`);
}

/** Short, sortable, collision-resistant id: base36 seconds + 3 random bytes. */
export function generateRunId(now: number = Date.now()): string {
  const time = Math.floor(now / 1000).toString(36);
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(3));
  const random = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${time}${random}`;
}

const COUNTERS = Symbol.for("spectarum.unique-counters");

/**
 * One counter per run and worker for the whole process, kept on `globalThis` so it survives a
 * test runner re-evaluating modules for each file: two contexts of the same worker (a session
 * per test file, say) never hand out the same value.
 */
const counters = sharedCounters();

function sharedCounters(): Map<string, number> {
  const store = globalThis as { [COUNTERS]?: Map<string, number> };
  store[COUNTERS] ??= new Map();
  return store[COUNTERS];
}

export function createRunContext(options: RunContextOptions = {}): RunContext {
  const runId = options.runId ?? resolveRunId(options.env);
  const workerIndex = options.workerIndex ?? 0;
  assertRunId(runId);
  if (!Number.isInteger(workerIndex) || workerIndex < 0) {
    throw new TypeError(`Invalid worker index ${workerIndex}: expected a non-negative integer.`);
  }

  const seed = options.seed ?? seedFromEnv(options.env ?? hostEnv()) ?? hash(runId);
  if (!Number.isInteger(seed) || seed < 0) {
    throw new TypeError(`Invalid seed ${seed}: expected a non-negative integer.`);
  }

  const key = `${runId}/${workerIndex}`;
  return {
    runId,
    workerIndex,
    seed,
    unique(label) {
      const counter = (counters.get(key) ?? 0) + 1;
      counters.set(key, counter);
      const base = `${UNIQUE_PREFIX}-${runPart(runId)}-w${workerIndex}-${counter}`;
      return label ? `${base}-${label}` : base;
    },
  };
}

/**
 * `sp-<run>-w<worker>-<n>` as a generator may shape it to fit a field: as written, in upper
 * case (`SP-<RUN>-W0-1`), with underscores (`sp_<run>_w0_1`), or inside an email or a URL.
 */
const SEPARATED = new RegExp(
  `(?<![A-Za-z0-9])${UNIQUE_PREFIX}([-_])([A-Za-z0-9]+)\\1w\\d+\\1\\d`,
  "i",
);

/** A value as `RunContext.unique` writes it, in parts: run, worker, counter and label. */
const UNIQUE_VALUE = new RegExp(`^${UNIQUE_PREFIX}-([a-z0-9]+)-w(\\d+)-(\\d+)(?:-(.*))?$`, "s");

/** The longest compact value read before its check: `sp`, a long run id, worker and counter. */
const MAX_COMPACT = 120;

/** Two letters or digits that a compact value's start must hash to: what tells it from a word. */
function compactCheck(start: string): string {
  return (hash(start) % 1296).toString(36).padStart(2, "0");
}

/**
 * The shape of a `RunContext.unique` value for a field that takes letters and digits only:
 * `sp<run>w<worker>n<n><check><label>`, e.g. `sp-12z03-w0-7-lamp` gives `sp12z03w0n7` and two
 * check characters, then `lamp`. The check lets any run recognise it (`isSpectarumValue`), where
 * a word that happens to start the same way (`Sparrow2`) does not pass. Upper-casing it keeps it
 * recognisable. A value `unique()` did not make loses its separators and nothing else.
 */
export function compactUnique(value: string): string {
  const parts = UNIQUE_VALUE.exec(value);
  if (parts === null) return value.replace(/[^A-Za-z0-9]/g, "");
  const [, run, worker, counter, label = ""] = parts;
  const start = `${UNIQUE_PREFIX}${run}w${worker}n${counter}`;
  return `${start}${compactCheck(start)}${label.replace(/[^A-Za-z0-9]/g, "")}`;
}

/**
 * A unique value (`RunContext.unique`) as digits only, for fields such as phone numbers:
 * the run, then the worker (2 digits), then the counter (at least 4). Cut from the start to fit
 * a field, it stays unique within the run as long as the worker and counter are kept; the run's
 * digits that fit keep runs apart. `undefined` for a value `unique` did not write.
 */
export function uniqueDigits(value: string): string | undefined {
  const parts = UNIQUE_VALUE.exec(value);
  if (parts === null) return undefined;
  const [, run = "", worker = "0", counter = "0"] = parts;
  let number = 0n;
  for (const char of run) number = number * 36n + BigInt(Number.parseInt(char, 36) || 0);
  return `${number}${worker.padStart(2, "0")}${counter.padStart(4, "0")}`;
}

/** The runs of the compact values (`compactUnique`) found in `value`, if it holds any. */
function compactRuns(value: string): string[] {
  const text = value.toLowerCase();
  const runs: string[] = [];
  const shape = new RegExp(`^${UNIQUE_PREFIX}([a-z0-9]+)w\\d+n\\d+$`);
  for (const { index } of text.matchAll(new RegExp(`(?<![a-z0-9])${UNIQUE_PREFIX}`, "g"))) {
    const last = Math.min(text.length - 2, index + MAX_COMPACT);
    for (let end = index + UNIQUE_PREFIX.length + 4; end <= last; end++) {
      const start = text.slice(index, end);
      const parts = shape.exec(start);
      if (parts?.[1] !== undefined && text.slice(end, end + 2) === compactCheck(start)) {
        runs.push(parts[1]);
      }
    }
  }
  return runs;
}

/**
 * True when a value was generated by `RunContext.unique` (optionally for a given run), in any
 * shape a generator gives it to fit its field: as written, in upper case, with underscores,
 * inside an email or a URL, or compact (`compactUnique`). This run's values also count with
 * their separators simply removed (`sp<run>w01`), as a hand-written `sample` may shape them;
 * that shape has nothing to tell it from a word, so it counts only when `runId` is given.
 */
export function isSpectarumValue(value: string, runId?: string): boolean {
  const separated = SEPARATED.exec(value);
  const compact = compactRuns(value);
  if (runId === undefined) return separated !== null || compact.length > 0;
  const run = runPart(runId);
  if (separated?.[2]?.toLowerCase() === run || compact.includes(run)) return true;
  return new RegExp(`(?<![A-Za-z0-9])${UNIQUE_PREFIX}${run}w\\d`, "i").test(value);
}

/**
 * Whether a record holds a `unique()` value in one of its own fields (not in a nested record it
 * refers to): the mark of a record a test made.
 */
export function holdsMarkedValue(record: unknown, runId?: string): boolean {
  if (record === null || typeof record !== "object" || Array.isArray(record)) return false;
  return Object.values(record).some(
    (value) => typeof value === "string" && isSpectarumValue(value, runId),
  );
}

/**
 * When the run that made a `unique()` value started, read from its run id, or `undefined` when
 * the id carries no time (one set through `SPECTARUM_RUN_ID`) or the value is not one.
 */
export function runStartedAt(value: string): number | undefined {
  const separated = SEPARATED.exec(value)?.[2];
  const parts = separated ? [separated.toLowerCase()] : compactRuns(value);
  for (const part of parts) {
    const runId = decodeRunPart(part);
    const time = runId && /^([0-9a-z]+)[0-9a-f]{6}$/.exec(runId)?.[1];
    if (!time) continue;
    const ms = Number.parseInt(time, 36) * 1000;
    // A generated id's time is after 2020 and not in the future.
    if (ms > Date.UTC(2020, 0, 1) && ms < Date.now() + 86_400_000) return ms;
  }
  return undefined;
}

/** The run id a run part spells, undoing `runPart`'s escapes; `undefined` when malformed. */
function decodeRunPart(part: string): string | undefined {
  const codes = Object.fromEntries(Object.entries(RUN_CODES).map(([char, code]) => [code, char]));
  let runId = "";
  for (let at = 0; at < part.length; at++) {
    const char = part.charAt(at);
    if (char !== "z") {
      runId += char;
      continue;
    }
    const code = part.charAt(++at);
    if (code === "u") runId += part.charAt(++at).toUpperCase();
    else if (codes[code] !== undefined) runId += codes[code];
    else return undefined;
  }
  return runId;
}

function seedFromEnv(env: Record<string, string | undefined>): number | undefined {
  const raw = env[SEED_ENV];
  if (raw === undefined || raw === "") return undefined;
  if (!/^\d+$/.test(raw)) {
    throw new TypeError(`${SEED_ENV} must be a non-negative integer, got "${raw}".`);
  }
  return Number(raw);
}

/** FNV-1a: a stable 32-bit hash, for seeds and seeded picks. */
export function hash(text: string): number {
  let value = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    value ^= text.charCodeAt(i);
    value = Math.imul(value, 0x01000193) >>> 0;
  }
  return value;
}
