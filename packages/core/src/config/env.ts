import { Secret } from "../secrets/secret.js";

const ENV_REF = Symbol.for("spectarum.envRef");

/**
 * A lazy reference to an environment variable. Config files hold references, not
 * values; they are read and parsed when the config is resolved, so all missing or
 * malformed variables are reported together, with their config path.
 */
export interface EnvRef<T> {
  /** Marks an `env()` reference. */
  readonly [ENV_REF]: true;
  /** Environment variable name. */
  readonly name: string;
  /** `true` when the resolved value is a `Secret`. */
  readonly secret: boolean;
  /** `true` when the variable may be absent (resolves to the default, or `undefined`). */
  readonly optional: boolean;
  /** The value when the variable is unset, for an optional reference. */
  readonly defaultValue: T | undefined;
  /** Human description of the expected format, used in error messages. */
  readonly expected: string;
  /** Parses the raw string; throws an Error describing the problem on bad input. */
  parse(raw: string): T;
}

/** A config value that is either given directly or read from the environment. */
export type Value<T> = T | EnvRef<T>;

interface RefOptions<T> {
  default?: T;
}

function makeRef<T>(
  name: string,
  expected: string,
  parse: (raw: string) => T,
  options: { secret?: boolean; optional?: boolean; default?: T | undefined } = {},
): EnvRef<T> {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) {
    throw new TypeError(`Invalid environment variable name "${name}".`);
  }
  return Object.freeze({
    [ENV_REF]: true as const,
    name,
    secret: options.secret ?? false,
    optional: options.optional ?? options.default !== undefined,
    defaultValue: options.default,
    expected,
    parse,
  });
}

const parseNumber = (raw: string): number => {
  const value = Number(raw.trim());
  if (raw.trim() === "" || !Number.isFinite(value)) throw new Error("not a number");
  return value;
};

const parseBoolean = (raw: string): boolean => {
  const value = raw.trim().toLowerCase();
  if (["1", "true", "yes", "on"].includes(value)) return true;
  if (["0", "false", "no", "off"].includes(value)) return false;
  throw new Error("not a boolean");
};

const parseUrl = (raw: string): string => {
  const url = new URL(raw.trim());
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error(`unsupported protocol "${url.protocol}"`);
  }
  return url.toString().replace(/\/$/, "");
};

/**
 * Reads a required string from the environment. `env.secret`, `env.url` and the others read other
 * kinds of value. Nothing is read until the config is resolved, so every missing or malformed
 * variable is reported at once, with its path in the config.
 *
 * @example
 * baseUrl: env.url("ADMIN_API_URL"),
 * auth: auth.login({ path: "/auth/login", credentials: { email: env("ADMIN_EMAIL"), password: env.secret("ADMIN_PASSWORD") } })
 */
export function env(name: string, options: RefOptions<string> = {}): EnvRef<string> {
  return makeRef(name, "a string", (raw) => raw, options);
}

// A namespace, not properties added to the function: their doc comments then reach the
// published types, and so the editor and the reference.
/** Reads other kinds of value from the environment: secrets, optional strings, numbers, booleans and URLs. */
export namespace env {
  /** A sensitive value, resolved as a `Secret` so it is never printed. */
  export const secret = (name: string): EnvRef<Secret> =>
    makeRef(name, "a secret", (raw) => new Secret(raw, name), { secret: true });

  /** An optional string: resolves to `undefined` when the variable is unset. */
  export const optional = (name: string): EnvRef<string | undefined> =>
    makeRef<string | undefined>(name, "a string", (raw) => raw, { optional: true });

  /** A number: `env.number("TIMEOUT_MS", { default: 30_000 })`. Anything else is reported. */
  export const number = (name: string, options: RefOptions<number> = {}): EnvRef<number> =>
    makeRef(name, "a number", parseNumber, options);

  /** A boolean, written `true`/`false`, `1`/`0`, `yes`/`no` or `on`/`off`, in any case. */
  export const boolean = (name: string, options: RefOptions<boolean> = {}): EnvRef<boolean> =>
    makeRef(name, "a boolean (true/false, 1/0, yes/no, on/off)", parseBoolean, options);

  /** An absolute http(s) URL, normalized without a trailing slash. */
  export const url = (name: string, options: RefOptions<string> = {}): EnvRef<string> =>
    makeRef(name, "an absolute http(s) URL", parseUrl, options);
}

export function isEnvRef(value: unknown): value is EnvRef<unknown> {
  return typeof value === "object" && value !== null && ENV_REF in value;
}

/** Where `env()` references are read from: `process.env`, or any map of names to values. */
export type EnvSource = Readonly<Record<string, string | undefined>>;

/** A reference read: its value, or why it could not be read. */
export type EnvResolution<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly message: string };

/** Resolves one reference against an environment. Never throws. */
export function resolveEnvRef<T>(ref: EnvRef<T>, source: EnvSource): EnvResolution<T> {
  const raw = source[ref.name];
  if (raw === undefined || raw === "") {
    if (ref.optional) return { ok: true, value: ref.defaultValue as T };
    return { ok: false, message: `environment variable ${ref.name} is not set` };
  }
  try {
    return { ok: true, value: ref.parse(raw) };
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    // Never echo the raw value of a secret.
    const shown = ref.secret ? "" : ` (got "${raw}")`;
    return {
      ok: false,
      message: `environment variable ${ref.name} must be ${ref.expected}: ${reason}${shown}`,
    };
  }
}

/** Reads a literal or `env()` value, recording a problem (and returning `undefined`) when it can't. */
export type ValueReader = <T>(value: Value<T> | undefined, path: string) => T | undefined;

/** Creates a `ValueReader` over `source` that appends problems to `issues`. */
export function valueReader(
  source: EnvSource,
  issues: { path: string; message: string }[],
): ValueReader {
  return <T>(value: Value<T> | undefined, path: string): T | undefined => {
    if (!isEnvRef(value)) return value;
    const result = resolveEnvRef(value, source);
    if (!result.ok) {
      issues.push({ path, message: result.message });
      return undefined;
    }
    return result.value as T;
  };
}
