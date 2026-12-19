import { createHash, randomBytes } from "node:crypto";
import { readdirSync, readFileSync, rmSync } from "node:fs";
import {
  lstat,
  mkdir,
  open,
  readFile,
  rename,
  rm,
  stat,
  unlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TokenStore } from "../http/auth.js";
import { assertRunId, RUN_ID_ENV, resolveRunId } from "../run/run-context.js";
import { formatLatency, type LatencySample, latencySummary } from "../session/latency.js";

/** What `fileTokenStore` takes. */
export interface FileTokenStoreOptions {
  /** The run whose workers share tokens. Defaults to `SPECTARUM_RUN_ID`, which runners set. */
  readonly runId?: string;
  /** Where token files go. Defaults to `<os temp dir>/spectarum-<runId>`. */
  readonly dir?: string;
  /** How long a worker waits for another's login before giving up. Defaults to 30 000 ms. */
  readonly timeoutMs?: number;
}

/**
 * Where a run's shared tokens are kept. Throws for a run id that is not one (see
 * `SPECTARUM_RUN_ID`), so a value such as `/../../home` can never point it, and the
 * `clearSharedTokens()` that deletes it, outside the temp folder.
 */
export function tokenDir(runId: string = resolveRunId()): string {
  return join(tmpdir(), `spectarum-${assertRunId(runId)}`);
}

/**
 * Shares tokens between the workers of one run through files: the first worker to need one
 * takes a lock and logs in, the others wait and read what it saved. Files are readable by the
 * current user only, named by a hash (never the credentials), and the folder is made only when a
 * login asks for `share: "run"`. Remove it when the run ends with `clearSharedTokens()`.
 *
 * The folder must be private: a folder, not a link, that belongs to the current user and that no
 * one else may write to. Otherwise, on a machine shared with other users, someone who made it
 * first could plant a token (and the tests would run as their account) or swap a file for a link.
 */
export function fileTokenStore(options: FileTokenStoreOptions = {}): TokenStore {
  const dir = options.dir ?? tokenDir(options.runId);
  const timeoutMs = options.timeoutMs ?? 30_000;

  const read = async (file: string): Promise<string | undefined> => {
    try {
      const token = await readFile(file, "utf8");
      return token === "" ? undefined : token;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      throw error;
    }
  };

  let ready: Promise<void> | undefined;

  return {
    async obtain(key, login, rejected) {
      ready ??= privateDir(dir);
      await ready;
      const name = createHash("sha256").update(key).digest("hex").slice(0, 32);
      const tokenFile = join(dir, `${name}.token`);
      const lockFile = join(dir, `${name}.lock`);
      const usable = (token: string | undefined): token is string =>
        token !== undefined && token !== rejected;
      const deadline = Date.now() + timeoutMs;

      for (;;) {
        const saved = await read(tokenFile);
        if (usable(saved)) return saved;

        let lock: Awaited<ReturnType<typeof open>> | undefined;
        try {
          lock = await open(lockFile, "wx", 0o600);
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
        }
        if (!lock) {
          // Another worker is logging in. A lock older than the timeout belongs to one that died.
          const age = await stat(lockFile).then(
            (info) => Date.now() - info.mtimeMs,
            () => 0,
          );
          if (age > timeoutMs) await unlink(lockFile).catch(() => {});
          if (Date.now() > deadline) {
            throw new Error(
              `Waited ${timeoutMs} ms for another worker to log in (share: "run"). Its login may be hanging; check the API, or remove ${lockFile}.`,
            );
          }
          await new Promise((resolve) => setTimeout(resolve, 50));
          continue;
        }

        try {
          // Someone may have saved a fresh token between our read and our lock.
          const again = await read(tokenFile);
          if (usable(again)) return again;
          const token = await login();
          // A new name, created only if nothing is there: never written through a planted link.
          const partial = `${tokenFile}.${randomBytes(8).toString("hex")}`;
          await writeFile(partial, token, { mode: 0o600, flag: "wx" });
          await rename(partial, tokenFile);
          return token;
        } finally {
          await lock.close();
          await unlink(lockFile).catch(() => {});
        }
      }
    },
  };
}

/** Makes `dir` if needed, then checks that only the current user can change what is in it. */
export async function privateDir(dir: string): Promise<void> {
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const info = await lstat(dir);
  const uid = process.getuid?.();
  const problem = !info.isDirectory()
    ? "is not a folder (it is a link or a file)"
    : uid !== undefined && info.uid !== uid
      ? "belongs to another user"
      : process.platform !== "win32" && (info.mode & 0o022) !== 0
        ? `can be written by other users (mode ${(info.mode & 0o777).toString(8)})`
        : undefined;
  if (problem) {
    throw new Error(
      `The shared token folder ${dir} ${problem}, so Spectarum will not keep tokens in it (share: "run"). Remove it, or give fileTokenStore({ dir }) a folder only you can write to.`,
    );
  }
}

/**
 * Deletes a run's shared tokens. The Playwright and Vitest packages do it when the run ends;
 * call it yourself when you set `SPECTARUM_RUN_ID` (to share one run across CI shards, say),
 * e.g. in a last CI step.
 */
export async function clearSharedTokens(runId: string = resolveRunId()): Promise<void> {
  await rm(tokenDir(runId), { recursive: true, force: true });
}

/**
 * Resolves the run id and, when this process is the one that starts the run (no
 * `SPECTARUM_RUN_ID` was set), deletes the run's shared tokens when it exits. Runner packages
 * call it while loading their config, in the main process, before workers start. A run id set
 * from outside belongs to whoever set it, so its tokens are left to `clearSharedTokens()`.
 */
export function startRun(env: Record<string, string | undefined> = process.env): string {
  const starts = !env[RUN_ID_ENV];
  const runId = resolveRunId(env);
  if (starts) {
    const dir = tokenDir(runId);
    process.once("exit", () => {
      printLatency(dir);
      rmSync(dir, { recursive: true, force: true });
    });
  }
  return runId;
}

const LATENCY_PREFIX = "latency-";

/**
 * Saves one worker's request times in the run's private folder (`latency: true` in the runner
 * options), for the summary the process that started the run prints when it exits. Only
 * operation names and milliseconds are written: no URL, header or body.
 */
export async function saveLatency(
  samples: readonly LatencySample[],
  runId: string = resolveRunId(),
): Promise<void> {
  if (samples.length === 0) return;
  const dir = tokenDir(runId);
  await privateDir(dir);
  const file = join(dir, `${LATENCY_PREFIX}${randomBytes(8).toString("hex")}.json`);
  const rows = samples.map(({ operation, ms }) => ({ operation, ms }));
  await writeFile(file, JSON.stringify(rows), { mode: 0o600, flag: "wx" });
}

/** Every worker's saved request times for a run. */
export function readLatency(runId: string = resolveRunId()): LatencySample[] {
  return latencyIn(tokenDir(runId));
}

function latencyIn(dir: string): LatencySample[] {
  let names: string[];
  try {
    names = readdirSync(dir).filter((name) => name.startsWith(LATENCY_PREFIX));
  } catch {
    return [];
  }
  const samples: LatencySample[] = [];
  for (const name of names) {
    try {
      const rows: unknown = JSON.parse(readFileSync(join(dir, name), "utf8"));
      if (!Array.isArray(rows)) continue;
      for (const row of rows as { operation?: unknown; ms?: unknown }[]) {
        if (typeof row.operation === "string" && typeof row.ms === "number")
          samples.push({ operation: row.operation, ms: row.ms });
      }
    } catch {
      // A worker that died mid-write leaves a partial file: skip it.
    }
  }
  return samples;
}

function printLatency(dir: string): void {
  const samples = latencyIn(dir);
  if (samples.length === 0) return;
  process.stdout.write(
    `\nSpectarum latency per operation (${samples.length} requests):\n${formatLatency(latencySummary(samples))}\n`,
  );
}
