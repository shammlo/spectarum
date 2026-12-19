/// <reference types="node" />
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseEnv } from "node:util";

/** Selects `.env.<environment>` files, e.g. `SPECTARUM_ENV=staging`. */
export const ENVIRONMENT_ENV = "SPECTARUM_ENV";

/** What `loadEnv` takes: where the `.env` files are, and which environment's to read. */
export interface LoadEnvOptions {
  /** Directory containing the files. Defaults to `process.cwd()`. */
  readonly cwd?: string;
  /** Environment name; defaults to `$SPECTARUM_ENV`. */
  readonly environment?: string;
  /** Target to write into. Defaults to `process.env`. */
  readonly target?: Record<string, string | undefined>;
  /** Let file values replace variables that are already set. Defaults to `false`. */
  readonly override?: boolean;
}

/** What `loadEnv` did: the files it read and the variables they set. */
export interface LoadEnvResult {
  /** Files that existed and were read, in load order. */
  readonly files: readonly string[];
  /** Variable names that were set by the files. */
  readonly applied: readonly string[];
}

/**
 * Loads `.env` files into the environment, in increasing precedence:
 *
 *   .env  →  .env.local  →  .env.<environment>  →  .env.<environment>.local
 *
 * Variables already present in the real environment win (CI secrets, shell
 * exports) unless `override` is set. `*.local` files are for machine-specific
 * values and should be git-ignored.
 */
export function loadEnv(options: LoadEnvOptions = {}): LoadEnvResult {
  const cwd = options.cwd ?? process.cwd();
  const target = options.target ?? process.env;
  const environment =
    options.environment ?? target[ENVIRONMENT_ENV] ?? process.env[ENVIRONMENT_ENV];
  if (environment !== undefined && !/^[A-Za-z0-9_-]+$/.test(environment)) {
    throw new Error(`Invalid environment name "${environment}".`);
  }

  const names = [".env", ".env.local"];
  if (environment) names.push(`.env.${environment}`, `.env.${environment}.local`);

  const merged: Record<string, string> = {};
  const files: string[] = [];
  for (const name of names) {
    const path = resolve(cwd, name);
    if (!existsSync(path)) continue;
    Object.assign(merged, parseEnv(readFileSync(path, "utf8")));
    files.push(path);
  }

  const applied: string[] = [];
  for (const [key, value] of Object.entries(merged)) {
    if (!options.override && target[key] !== undefined) continue;
    target[key] = value;
    applied.push(key);
  }
  return { files, applied };
}
