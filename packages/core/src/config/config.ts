import { type AccessDefinition, personaOn } from "../access/access.js";
import type { ErrorAdapter } from "../api-errors/types.js";
import type { Leniency } from "../assert/compare.js";
import type { DataSource } from "../data/source.js";
import type { AuthStrategy, TokenStore } from "../http/auth.js";
import type { KeyCase } from "../http/case.js";
import type { FormNotation } from "../http/form.js";
import type { ResponseOptions } from "../http/response.js";
import { API_DEFAULT_KEYS, NEEDS_ACCESS, type SuiteDefaults } from "../plan/defaults.js";
import { Redactor } from "../secrets/redactor.js";
import { isSecret, type Secret } from "../secrets/secret.js";
import { hostEnv } from "../util/host-env.js";
import { type EnvSource, type Value, valueReader } from "./env.js";

/** One API surface under test (e.g. an admin API and a partner API), with its own base URL and auth. */
export interface PlatformConfig {
  /** Absolute http(s) URL, e.g. `env.url("ADMIN_API_URL")`. */
  readonly baseUrl: Value<string>;
  /** Path prefix for every resource on this platform, e.g. `/api/v1`. */
  readonly prefix?: Value<string>;
  /** Headers sent with every request. Use `env.secret()` for sensitive ones. */
  readonly headers?: Readonly<Record<string, Value<string> | Value<Secret>>>;
  /** Per-request timeout in milliseconds. Defaults to 30 000. */
  readonly timeoutMs?: Value<number>;
  /** How requests authenticate: `auth.login(…)`, `auth.bearer(…)`, `auth.apiKey(…)`. */
  readonly auth?: AuthStrategy;
  /** How this API reports errors. Defaults to `errorAdapters.auto`. */
  readonly errors?: ErrorAdapter;
  /** How successful bodies are unwrapped and re-keyed, e.g. `{ unwrap: "data", keys: "camel" }`. */
  readonly response?: ResponseOptions;
  /** Re-keys JSON request bodies, e.g. `"snake"` to write camelCase against a snake_case API. */
  readonly requestKeys?: KeyCase;
  /**
   * How bodies with files are sent as multipart/form-data. `notation: "dot"` (default) names
   * nested fields `address.city` and `items.0.name` and repeats a list's key (`tags=a&tags=b`),
   * as Django REST Framework reads them; `"brackets"` names them `address[city]`,
   * `items[0][name]` and `tags[]` (Rails, Laravel). Keys follow `requestKeys`.
   */
  readonly multipart?: { readonly notation?: FormNotation };
  /**
   * How a plain dependency (`dependsOn: { categoryId: categories }`) is provided on this
   * platform: `create` (default) a new record per test; `existing` pick one the API has;
   * `existing-or-create` pick one, creating it only when none exists. For environments where
   * tests may not create everything, e.g. a shared staging API. `shared()` and `existing()`
   * on the resource always win.
   */
  readonly dependencies?: Value<DependencyMode>;
  /**
   * Sends a request again when the API answers one of `on` (default `[429, 503]`), up to `times`
   * more times (default 3), waiting `delayMs` (default 1000, doubled each time) or the
   * response's `Retry-After`, at most 30 s. Only `methods` are resent (default GET, HEAD,
   * OPTIONS, PUT, DELETE: sending them twice does no harm), except after a 429 or a refused
   * connection, which mean the API never ran the request. Left out, no request is retried.
   */
  readonly retry?: RetryOptions;
  /**
   * The slowest any operation on this platform may answer, in milliseconds; an operation's own
   * `maxDurationMs` wins. A slower answer fails the call.
   */
  readonly maxDurationMs?: Value<number>;
  /**
   * Which redirects are followed: `"same-origin"` (default) follows one within the request's
   * own scheme, host and port and returns any other as the 3xx it is; `"none"` follows none, to
   * test the redirects themselves. A redirect elsewhere is never followed: it would carry the
   * request's credentials and body to a host nothing checked.
   */
  readonly redirect?: RedirectMode;
  /**
   * Refuse every request but GET, HEAD and OPTIONS before it is sent (sign-in excepted), with a
   * `ReadOnlyError`. For smoke tests against an environment nothing may change, such as
   * production: point read-only tests at it.
   */
  readonly readOnly?: Value<boolean>;
  /** Runs around every request the platform sends, sign-ins and retries included. */
  readonly hooks?: PlatformHooks;
  /**
   * TLS for an API behind a private certificate authority or mutual TLS: `ca` to trust, a client
   * `cert` and `key` (PEM text, e.g. `env.secret("CLIENT_KEY")` or `readFileSync(…, "utf8")`),
   * and `rejectUnauthorized: false` to accept any server certificate (never against production).
   * Needs a transport that applies it: the Playwright and Vitest runners' do, and
   * `nodeTransport()` from `@spectarum/core/node`; any other refuses to send.
   */
  readonly tls?: TlsConfig;
  /**
   * An HTTP proxy every request goes through: `env("HTTPS_PROXY")`, `http://user:pass@proxy:3128`.
   * Its credentials are masked. Needs a transport that applies it, as `tls` does.
   */
  readonly proxy?: Value<string> | Value<Secret>;
  /**
   * The most requests one worker sends to this platform at once; the rest wait their turn. For
   * APIs that throttle or fall over under parallel load.
   */
  readonly maxConcurrency?: Value<number>;
}

/** TLS for an API behind a private certificate authority or mutual TLS. Values may be `env()` references. */
export interface TlsConfig {
  /** Certificate authorities to trust, PEM. */
  readonly ca?: Value<string> | Value<Secret> | readonly (string | Secret)[];
  /** Client certificate for mutual TLS, PEM. */
  readonly cert?: Value<string> | Value<Secret>;
  /** Its private key, PEM. Masked everywhere. */
  readonly key?: Value<string> | Value<Secret>;
  /** The key's passphrase. Masked everywhere. */
  readonly passphrase?: Value<string> | Value<Secret>;
  /** `false` accepts any server certificate. Default true. */
  readonly rejectUnauthorized?: Value<boolean>;
}

/** A platform's `tls`, with its `env()` values read. */
export interface ResolvedTls {
  /** Certificate authorities to trust, PEM. */
  readonly ca?: string | Secret | readonly (string | Secret)[];
  /** Client certificate for mutual TLS, PEM. */
  readonly cert?: string | Secret;
  /** The certificate's private key, PEM. */
  readonly key?: string | Secret;
  /** The key's passphrase. */
  readonly passphrase?: string | Secret;
  /** `false` accepts any server certificate. */
  readonly rejectUnauthorized?: boolean;
}

/** Which redirects a platform follows: `"same-origin"` (the default) or `"none"`. */
export type RedirectMode = "same-origin" | "none";
const REDIRECT_MODES = new Set<string>(["same-origin", "none"]);

/** What a hook sees of a request, and may change in `onRequest`. */
export interface HookRequest {
  /** The request's method: `"GET"`, `"POST"`… */
  readonly method: string;
  /** The full URL, query included. */
  readonly url: string;
  /** The headers as they will be sent. */
  readonly headers: Readonly<Record<string, string>>;
  /** The body as it will be sent: a JSON string, a form, bytes, or nothing. */
  readonly body?: unknown;
}

/** Functions that run around every request a platform sends: `onRequest` before, `onResponse` after. */
export interface PlatformHooks {
  /**
   * Before each request goes out (each retry and redirect too): return headers to add or
   * replace, e.g. an HMAC signature, a tenant or correlation id. Their values are never logged
   * when the header's name is sensitive.
   */
  onRequest?(
    request: HookRequest,
  ):
    | Readonly<Record<string, string>>
    | undefined
    | Promise<Readonly<Record<string, string>> | undefined>;
  /** After each response arrives, to log or collect it. Its return value is ignored. */
  onResponse?(
    response: { readonly status: number; readonly headers: Readonly<Record<string, string>> },
    request: HookRequest,
  ): unknown;
}

/** When a platform sends a request again, and how long it waits between tries. */
export interface RetryOptions {
  /** The statuses that send the request again. Defaults to `[429, 503]`. */
  readonly on?: readonly number[];
  /** How many more times to send it. Defaults to 3. */
  readonly times?: number;
  /** The first wait, in milliseconds, doubled each time. Defaults to 1000; a `Retry-After` wins. */
  readonly delayMs?: number;
  /** The methods resent after any status in `on` or a network error. A POST may have run once. */
  readonly methods?: readonly string[];
  /** Resend after a network error too (not a timeout). Default true. */
  readonly networkErrors?: boolean;
  /**
   * Waits a random 50 to 100% of each computed delay, so workers rate-limited together do not
   * retry together. Default true. `Retry-After` is waited as the API says.
   */
  readonly jitter?: boolean;
  /** The most time all retries of one request may take, waits included; past it, no more. */
  readonly maxElapsedMs?: number;
}

/** How a plain dependency is provided: `"create"` a new record per test, `"existing"` one the API has, or `"existing-or-create"`. */
export type DependencyMode = "create" | "existing" | "existing-or-create";
const DEPENDENCY_MODES = new Set<string>(["create", "existing", "existing-or-create"]);

/** The config's platforms, by name. */
export type PlatformsConfig = Readonly<Record<string, PlatformConfig>>;

/** What `defineConfig` takes: the platforms, and the settings shared by every test. */
export interface SpectarumConfig<TPlatforms extends PlatformsConfig = PlatformsConfig> {
  /** Each API you test, by a name you choose: where it is and how to sign in. */
  readonly platforms: TPlatforms;
  /** How to provision users with exact permissions, for permission tests. See `defineAccess`. */
  readonly access?: AccessDefinition;
  /**
   * Generates create payloads from each resource's `create.body`. A resource's `sample`,
   * `dependsOn` and per-call overrides win over it. Left out, the Playwright and Vitest runners
   * use `schemaData()` from `@spectarum/data` when it is installed; `false` turns generated data
   * off, so every resource needs a `sample`.
   */
  readonly data?: DataSource | false;
  /** How assertions and generated checks compare values. */
  readonly assert?: AssertSettings;
  /**
   * `false` keeps every record tests create, dependencies too, to look at them after the run;
   * each is reported as `kept`. Defaults to `true`: all of them are deleted when the test ends.
   */
  readonly cleanup?: boolean | CleanupSettings;
  /**
   * Checks every suite of a kind gets, so each does not have to ask:
   * `{ api: { unauthenticated: true, permissions: true }, web: { a11y: true } }`. A suite's own
   * setting wins: `crudSuite(staff, { permissions: false })` leaves them out of that one.
   */
  readonly suites?: SuiteDefaults;
  /**
   * Masks more than Spectarum masks on its own (passwords, tokens, keys…) in errors, reports and
   * logs: `keys`, field and header names whose values are always masked (`"iban"`, `/^x-tenant/`);
   * `patterns`, text masked wherever it appears (`/\b\d{3}-\d{2}-\d{4}\b/` for a US SSN).
   */
  readonly redact?: RedactSettings;
  /**
   * The only hosts tests may reach: `["localhost", "127.0.0.1", /\.test$/]`. A string is a host
   * name, a pattern is tested against it. Every platform's `baseUrl` (and a browser runner's
   * `baseURL`) must match, or nothing runs: a guard against pointing a run at production.
   */
  readonly allowedHosts?: readonly (string | RegExp)[];
}

/** The config's `assert`: how assertions compare values. */
export interface AssertSettings {
  /**
   * Whether equivalent representations count as equal: `"10.50"` and `10.5`, `DRAFT` and
   * `draft`, two formats of one instant, `createdAt` and `created_at`. `true` turns every rule
   * on, `{ numbers: true }` one; `false` compares exactly everywhere. Left out, assertions
   * compare exactly, and the generated read-back after a write lets numbers and dates differ in
   * notation only (`10.5` and `"10.50"`).
   */
  readonly lenient?: Leniency;
}

/** The config's `cleanup` as an object: which records are deleted, and how many at once. */
export interface CleanupSettings {
  /**
   * Delete a created record only when it holds a `unique()` value: one the API answered with
   * instead (an upsert that returned an existing record) is kept and reported as `kept`. For
   * APIs where a create may hand back a real record.
   */
  readonly onlyMarked?: boolean;
  /**
   * How many records are removed at once when a test ends. Defaults to 1: newest first, one at a
   * time, so children go before their parents. More is faster for tests that make many records;
   * a parent refused while its child is still going is tried again once the child is gone.
   */
  readonly concurrency?: number;
}

/** The config's `redact`: more to mask in errors, reports and logs. */
export interface RedactSettings {
  /** Field and header names whose values are always masked: `"iban"`, `/^x-tenant/`. */
  readonly keys?: readonly (string | RegExp)[];
  /** Text masked wherever it appears, such as a national id number. */
  readonly patterns?: readonly RegExp[];
}

/** A platform after `resolveConfig`: `env()` values read, defaults filled and URLs normalized. */
export interface ResolvedPlatform {
  /** The platform's name, from the config's `platforms`. */
  readonly name: string;
  /** Normalized: no trailing slash. */
  readonly baseUrl: string;
  /** Normalized: empty, or a leading slash and no trailing slash. */
  readonly prefix: string;
  /** Headers sent with every request; secret values stay `Secret`s. */
  readonly headers: Readonly<Record<string, string | Secret>>;
  /** Per-request timeout, in milliseconds. */
  readonly timeoutMs: number;
  /** Bound: its `env()` values are resolved. */
  readonly auth?: AuthStrategy;
  /** How this API reports errors. */
  readonly errors?: ErrorAdapter;
  /** How successful bodies are unwrapped and re-keyed. */
  readonly response?: ResponseOptions;
  /** How JSON request bodies are re-keyed. */
  readonly requestKeys?: KeyCase;
  /** How bodies with files are sent as multipart/form-data. */
  readonly multipart?: { readonly notation?: FormNotation };
  /** Set only when configured; `create` otherwise. */
  readonly dependencies?: DependencyMode;
  /** Set only when configured: no request is retried otherwise. */
  readonly retry?: Required<Omit<RetryOptions, "maxElapsedMs">> & {
    readonly maxElapsedMs?: number;
  };
  /** The slowest any operation may answer, in milliseconds. */
  readonly maxDurationMs?: number;
  /** Set only when configured: `"same-origin"` otherwise. */
  readonly redirect?: RedirectMode;
  /** Refuses every request but GET, HEAD and OPTIONS. */
  readonly readOnly?: boolean;
  /** Functions that run around every request. */
  readonly hooks?: PlatformHooks;
  /** The config's `allowedHosts`, checked on every request this platform sends. */
  readonly allowedHosts?: readonly (string | RegExp)[];
  /** TLS for a private certificate authority or mutual TLS. */
  readonly tls?: ResolvedTls;
  /** The proxy requests go through. */
  readonly proxy?: string | Secret;
  /** The most requests one worker sends at once. */
  readonly maxConcurrency?: number;
}

/** The config after `resolveConfig`: every `env()` value read and checked. Sessions and clients take it. */
export interface ResolvedConfig<TName extends string = string> {
  /** The platforms, by name. */
  readonly platforms: Readonly<Record<TName, ResolvedPlatform>>;
  /** Pre-loaded with every secret found in the config. */
  readonly redactor: Redactor;
  /** How to provision users with exact permissions. */
  readonly access?: AccessDefinition;
  /** Generates create payloads from schemas. */
  readonly data?: DataSource;
  /** How assertions compare values. */
  readonly assert?: AssertSettings;
  /** `false`: tests keep what they create. */
  readonly cleanup?: boolean;
  /** Set only when configured: created records without a `unique()` value are kept. */
  readonly onlyMarked?: boolean;
  /** Set only when configured: how many records a cleanup removes at once. */
  readonly cleanupConcurrency?: number;
  /** The only hosts tests may reach. */
  readonly allowedHosts?: readonly (string | RegExp)[];
  /**
   * Where logins with `share: "run"` keep their token for the run's other workers. Not part of
   * the config file: sessions set it from `SessionOptions.tokens`.
   */
  readonly tokens?: TokenStore;
}

/** A platform's per-request timeout when its `timeoutMs` is not set: 30 seconds. */
export const DEFAULT_TIMEOUT_MS = 30_000;
const PLATFORM_KEYS = new Set<string>([
  "baseUrl",
  "prefix",
  "headers",
  "timeoutMs",
  "auth",
  "errors",
  "response",
  "requestKeys",
  "multipart",
  "dependencies",
  "retry",
  "maxDurationMs",
  "redirect",
  "readOnly",
  "hooks",
  "tls",
  "proxy",
  "maxConcurrency",
]);
const NOTATIONS = new Set<string>(["dot", "brackets"]);
const KEY_CASES = new Set<string>(["camel", "snake", "preserve"]);
const PLATFORM_NAME = /^[a-z][a-zA-Z0-9_-]*$/;
const HEADER_NAME = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;

/**
 * Declares the Spectarum configuration. Values may be literals or `env()` references;
 * nothing is read from the environment until `resolveConfig`.
 *
 * @example
 * export default defineConfig({
 *   platforms: {
 *     admin: { baseUrl: env.url("ADMIN_API_URL"), prefix: "/api/v1" },
 *     partner: { baseUrl: env.url("PARTNER_API_URL"), headers: { "X-Api-Key": env.secret("PARTNER_KEY") } },
 *   },
 * });
 */
export function defineConfig<const TPlatforms extends PlatformsConfig>(
  config: SpectarumConfig<TPlatforms>,
): SpectarumConfig<TPlatforms> {
  return config;
}

/** One problem `resolveConfig` found, at a path in the config. */
export interface ConfigIssue {
  /** Dotted path into the config, e.g. `platforms.admin.baseUrl`. */
  readonly path: string;
  /** What is wrong, and often how to fix it. */
  readonly message: string;
}

/** The config cannot be used: every problem found, listed together with its path. */
export class ConfigError extends Error {
  /** Always `"ConfigError"`. */
  override readonly name = "ConfigError";
  constructor(
    /** Every problem found, each with its path. */
    readonly issues: readonly ConfigIssue[],
  ) {
    const count = issues.length === 1 ? "1 problem" : `${issues.length} problems`;
    super(
      `Invalid Spectarum config (${count}):\n${issues.map((i) => `  - ${i.path}: ${i.message}`).join("\n")}`,
    );
  }
}

/** What `resolveConfig` takes besides the config. */
export interface ResolveConfigOptions {
  /** Environment to read `env()` references from. Defaults to `process.env`. */
  readonly env?: EnvSource;
}

/**
 * Reads every `env()` reference, validates and normalizes the config, and collects
 * every problem before throwing a single `ConfigError`.
 */
export function resolveConfig<TPlatforms extends PlatformsConfig>(
  config: SpectarumConfig<TPlatforms>,
  options: ResolveConfigOptions = {},
): ResolvedConfig<keyof TPlatforms & string> {
  const source = options.env ?? hostEnv();
  const issues: ConfigIssue[] = [];
  const redactor = new Redactor();

  const read = valueReader(source, issues);

  const platforms: Record<string, ResolvedPlatform> = {};
  const entries =
    config && typeof config.platforms === "object" && config.platforms !== null
      ? Object.entries(config.platforms)
      : [];
  if (entries.length === 0) {
    issues.push({ path: "platforms", message: "define at least one platform" });
  }

  for (const [name, platform] of entries) {
    const at = `platforms.${name}`;
    if (!PLATFORM_NAME.test(name)) {
      issues.push({
        path: at,
        message:
          "platform names must start with a lowercase letter and use only letters, digits, _ or -",
      });
    }
    for (const key of Object.keys(platform)) {
      if (!PLATFORM_KEYS.has(key)) {
        issues.push({
          path: `${at}.${key}`,
          message: `unknown option (expected one of: ${[...PLATFORM_KEYS].join(", ")})`,
        });
      }
    }

    const baseUrl = normalizeBaseUrl(
      read(platform.baseUrl, `${at}.baseUrl`),
      `${at}.baseUrl`,
      issues,
    );
    const prefix = normalizePrefix(
      read(platform.prefix, `${at}.prefix`) ?? "",
      `${at}.prefix`,
      issues,
    );
    const timeoutMs = read(platform.timeoutMs, `${at}.timeoutMs`) ?? DEFAULT_TIMEOUT_MS;
    if (typeof timeoutMs !== "number" || !Number.isFinite(timeoutMs) || timeoutMs <= 0) {
      issues.push({
        path: `${at}.timeoutMs`,
        message: "must be a positive number of milliseconds",
      });
    }

    const headers: Record<string, string | Secret> = {};
    for (const [header, value] of Object.entries(platform.headers ?? {})) {
      const path = `${at}.headers.${header}`;
      if (!HEADER_NAME.test(header)) {
        issues.push({ path, message: "is not a valid HTTP header name" });
        continue;
      }
      const resolved = read<string | Secret>(value, path);
      if (resolved === undefined) continue;
      if (typeof resolved !== "string" && !isSecret(resolved)) {
        issues.push({ path, message: "must be a string or env.secret()" });
        continue;
      }
      if (isSecret(resolved)) redactor.add(resolved);
      headers[header] = resolved;
    }

    let auth: AuthStrategy | undefined;
    if (platform.auth !== undefined) {
      if (typeof platform.auth?.headers !== "function") {
        issues.push({
          path: `${at}.auth`,
          message: "must be an auth strategy, e.g. auth.login(…)",
        });
      } else {
        auth = platform.auth.bind ? platform.auth.bind(read, `${at}.auth`) : platform.auth;
      }
    }
    if (platform.errors !== undefined && typeof platform.errors?.parse !== "function") {
      issues.push({
        path: `${at}.errors`,
        message: "must be an error adapter, e.g. errorAdapters.drf",
      });
    }
    for (const [path, value] of [
      [`${at}.requestKeys`, platform.requestKeys],
      [`${at}.response.keys`, platform.response?.keys],
    ] as const) {
      if (value !== undefined && !KEY_CASES.has(value)) {
        issues.push({ path, message: `must be one of: ${[...KEY_CASES].join(", ")}` });
      }
    }

    const notation = platform.multipart?.notation;
    if (notation !== undefined && !NOTATIONS.has(notation)) {
      issues.push({
        path: `${at}.multipart.notation`,
        message: `must be one of: ${[...NOTATIONS].join(", ")}`,
      });
    }

    const dependencies = read(platform.dependencies, `${at}.dependencies`);
    if (dependencies !== undefined && !DEPENDENCY_MODES.has(dependencies)) {
      issues.push({
        path: `${at}.dependencies`,
        message: `must be one of: ${[...DEPENDENCY_MODES].join(", ")}`,
      });
    }

    const retry = retryOptions(platform.retry, `${at}.retry`, issues);
    const maxDurationMs = read(platform.maxDurationMs, `${at}.maxDurationMs`);
    if (
      maxDurationMs !== undefined &&
      (typeof maxDurationMs !== "number" || !Number.isFinite(maxDurationMs) || maxDurationMs <= 0)
    ) {
      issues.push({
        path: `${at}.maxDurationMs`,
        message: "must be a positive number of milliseconds",
      });
    }
    if (platform.redirect !== undefined && !REDIRECT_MODES.has(platform.redirect)) {
      issues.push({
        path: `${at}.redirect`,
        message: `must be one of: ${[...REDIRECT_MODES].join(", ")}`,
      });
    }
    const readOnly = read(platform.readOnly, `${at}.readOnly`);
    if (readOnly !== undefined && typeof readOnly !== "boolean") {
      issues.push({ path: `${at}.readOnly`, message: "must be true or false" });
    }
    const hooks = platform.hooks;
    if (hooks !== undefined) {
      if (typeof hooks !== "object" || hooks === null) {
        issues.push({ path: `${at}.hooks`, message: "must be an object" });
      } else {
        for (const [key, hook] of Object.entries(hooks)) {
          if (key !== "onRequest" && key !== "onResponse") {
            issues.push({
              path: `${at}.hooks.${key}`,
              message: "unknown hook (expected onRequest or onResponse)",
            });
          } else if (typeof hook !== "function") {
            issues.push({ path: `${at}.hooks.${key}`, message: "must be a function" });
          }
        }
      }
    }
    const tls = tlsOptions(platform.tls, `${at}.tls`, read, issues, redactor);
    const proxy = proxyOption(platform.proxy, `${at}.proxy`, read, issues, redactor);
    const maxConcurrency = read(platform.maxConcurrency, `${at}.maxConcurrency`);
    if (
      maxConcurrency !== undefined &&
      (typeof maxConcurrency !== "number" ||
        !Number.isInteger(maxConcurrency) ||
        maxConcurrency < 1)
    ) {
      issues.push({ path: `${at}.maxConcurrency`, message: "must be a whole number above 0" });
    }
    const hostsListed = Array.isArray(config.allowedHosts) && config.allowedHosts.length > 0;
    const notAllowed =
      baseUrl && Array.isArray(config.allowedHosts) && config.allowedHosts.length > 0
        ? hostProblem(baseUrl, config.allowedHosts)
        : undefined;
    if (notAllowed) issues.push({ path: `${at}.baseUrl`, message: notAllowed });

    platforms[name] = Object.freeze({
      name,
      baseUrl: baseUrl ?? "",
      prefix,
      headers: Object.freeze(headers),
      timeoutMs,
      ...(auth && { auth }),
      ...(platform.errors && { errors: platform.errors }),
      ...(platform.response && { response: Object.freeze({ ...platform.response }) }),
      ...(platform.requestKeys && { requestKeys: platform.requestKeys }),
      ...(platform.multipart && { multipart: Object.freeze({ ...platform.multipart }) }),
      ...(dependencies && { dependencies }),
      ...(retry && { retry }),
      ...(maxDurationMs !== undefined && { maxDurationMs }),
      ...(platform.redirect && { redirect: platform.redirect }),
      ...(readOnly === true && { readOnly }),
      ...(hooks && { hooks: Object.freeze({ ...hooks }) }),
      ...(hostsListed && { allowedHosts: Object.freeze([...(config.allowedHosts ?? [])]) }),
      ...(tls && { tls }),
      ...(proxy !== undefined && { proxy }),
      ...(maxConcurrency !== undefined && { maxConcurrency }),
    });
  }

  let access = config?.access;
  if (access !== undefined && !Object.hasOwn(platforms, access.platform)) {
    issues.push({
      path: "access.platform",
      message: `must be one of the platforms (${Object.keys(platforms).join(", ")})`,
    });
  }
  if (access?.personas) {
    // Bind persona credentials now, so a missing env value is reported with the rest.
    const own = access.platform;
    const personas = Object.fromEntries(
      Object.entries(access.personas).map(([name, persona]) => {
        const { platform, auth } = personaOn(persona, own);
        if (platform !== own && !Object.hasOwn(platforms, platform)) {
          issues.push({
            path: `access.personas.${name}.platform`,
            message: `must be one of the platforms (${Object.keys(platforms).join(", ")})`,
          });
        }
        const bound = auth.bind ? auth.bind(read, `access.personas.${name}`) : auth;
        return [name, platform === own ? bound : { platform, auth: bound }];
      }),
    );
    access = Object.freeze({ ...access, personas: Object.freeze(personas) });
  }

  const data = config?.data;
  if (data !== undefined && data !== false && typeof data?.generate !== "function") {
    issues.push({
      path: "data",
      message: "expected a data source, such as `schemaData()` from @spectarum/data, or `false`",
    });
  }

  issues.push(...suiteIssues(config?.suites));
  if (config?.suites?.api?.permissions && !config.access?.provision) {
    issues.push({
      path: "suites.api.permissions",
      message: NEEDS_ACCESS.slice(NEEDS_ACCESS.indexOf(":") + 2),
    });
  }

  const assert = config?.assert;
  const lenient = assert?.lenient;
  if (lenient !== undefined && typeof lenient !== "boolean") {
    const rules = new Set(["numbers", "case", "dates", "keys"]);
    if (typeof lenient !== "object" || lenient === null) {
      issues.push({
        path: "assert.lenient",
        message: "must be true, false or { numbers, case, dates, keys }",
      });
    } else {
      for (const [rule, value] of Object.entries(lenient)) {
        if (!rules.has(rule)) {
          issues.push({
            path: `assert.lenient.${rule}`,
            message: `unknown rule (expected one of: ${[...rules].join(", ")})`,
          });
        } else if (typeof value !== "boolean") {
          issues.push({ path: `assert.lenient.${rule}`, message: "must be true or false" });
        }
      }
    }
  }

  const cleanup = config?.cleanup;
  let onlyMarked = false;
  let cleanupConcurrency: number | undefined;
  if (typeof cleanup === "object" && cleanup !== null) {
    for (const [key, value] of Object.entries(cleanup)) {
      if (key === "onlyMarked") {
        if (typeof value !== "boolean") {
          issues.push({ path: "cleanup.onlyMarked", message: "must be true or false" });
        } else onlyMarked = value;
      } else if (key === "concurrency") {
        if (!Number.isInteger(value) || (value as number) < 1) {
          issues.push({ path: "cleanup.concurrency", message: "must be a whole number above 0" });
        } else cleanupConcurrency = value as number;
      } else {
        issues.push({
          path: `cleanup.${key}`,
          message: "unknown option (expected onlyMarked or concurrency)",
        });
      }
    }
  } else if (cleanup !== undefined && typeof cleanup !== "boolean") {
    issues.push({ path: "cleanup", message: "must be true, false or { onlyMarked, concurrency }" });
  }

  const redact = config?.redact;
  if (redact !== undefined) {
    if (typeof redact !== "object" || redact === null) {
      issues.push({ path: "redact", message: "must be { keys, patterns }" });
    } else {
      for (const key of Object.keys(redact)) {
        if (key !== "keys" && key !== "patterns") {
          issues.push({
            path: `redact.${key}`,
            message: "unknown option (expected keys or patterns)",
          });
        }
      }
      const { keys = [], patterns = [] } = redact;
      if (
        !Array.isArray(keys) ||
        keys.some((key) => typeof key !== "string" && !(key instanceof RegExp))
      ) {
        issues.push({ path: "redact.keys", message: "must be a list of names or patterns" });
      } else redactor.addKeys(keys);
      if (!Array.isArray(patterns) || patterns.some((pattern) => !(pattern instanceof RegExp))) {
        issues.push({ path: "redact.patterns", message: "must be a list of patterns" });
      } else redactor.addPatterns(patterns);
    }
  }

  const allowedHosts = config?.allowedHosts;
  if (
    allowedHosts !== undefined &&
    (!Array.isArray(allowedHosts) ||
      allowedHosts.length === 0 ||
      allowedHosts.some((rule) => typeof rule !== "string" && !(rule instanceof RegExp)))
  ) {
    issues.push({ path: "allowedHosts", message: "must be a list of host names or patterns" });
  }

  if (issues.length > 0) throw new ConfigError(issues);
  return Object.freeze({
    platforms: Object.freeze(platforms) as Record<keyof TPlatforms & string, ResolvedPlatform>,
    redactor,
    ...(access && { access }),
    ...(data && { data }),
    ...(assert && { assert: Object.freeze({ ...assert }) }),
    ...(cleanup === false && { cleanup }),
    ...(onlyMarked && { onlyMarked }),
    ...(cleanupConcurrency !== undefined && { cleanupConcurrency }),
    ...(allowedHosts && { allowedHosts: Object.freeze([...allowedHosts]) }),
  });
}

function normalizeBaseUrl(value: unknown, path: string, issues: ConfigIssue[]): string | undefined {
  if (value === undefined) {
    // Either an env issue was already recorded, or the option is missing.
    if (!issues.some((issue) => issue.path === path)) {
      issues.push({ path, message: "is required" });
    }
    return undefined;
  }
  if (typeof value !== "string") {
    issues.push({ path, message: "must be a string" });
    return undefined;
  }
  try {
    const url = new URL(value);
    if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error();
    if (url.search || url.hash) {
      issues.push({ path, message: "must not contain a query string or fragment" });
    }
    return `${url.origin}${url.pathname}`.replace(/\/+$/, "");
  } catch {
    issues.push({ path, message: `must be an absolute http(s) URL (got "${value}")` });
    return undefined;
  }
}

function normalizePrefix(value: unknown, path: string, issues: ConfigIssue[]): string {
  if (typeof value !== "string") {
    issues.push({ path, message: "must be a string" });
    return "";
  }
  const trimmed = value.trim().replace(/^\/+|\/+$/g, "");
  if (/[?#\s]/.test(trimmed)) {
    issues.push({ path, message: "must be a plain path without spaces, query or fragment" });
  }
  return trimmed ? `/${trimmed}` : "";
}

const TLS_KEYS = new Set(["ca", "cert", "key", "passphrase", "rejectUnauthorized"]);

/** A platform's `tls`, its secrets registered with the redactor. */
function tlsOptions(
  tls: TlsConfig | undefined,
  at: string,
  read: ReturnType<typeof valueReader>,
  issues: ConfigIssue[],
  redactor: Redactor,
): ResolvedTls | undefined {
  if (tls === undefined) return undefined;
  if (typeof tls !== "object" || tls === null) {
    issues.push({ path: at, message: "must be { ca, cert, key, passphrase, rejectUnauthorized }" });
    return undefined;
  }
  const resolved: Record<string, unknown> = {};
  for (const key of Object.keys(tls)) {
    if (!TLS_KEYS.has(key)) {
      issues.push({
        path: `${at}.${key}`,
        message: `unknown option (expected one of: ${[...TLS_KEYS].join(", ")})`,
      });
    }
  }
  const pem = (value: unknown, path: string, secret: boolean): string | Secret | undefined => {
    const text = read<string | Secret>(value as Value<string | Secret>, path);
    if (text === undefined) return undefined;
    if (typeof text !== "string" && !isSecret(text)) {
      issues.push({ path, message: "must be PEM text or env.secret()" });
      return undefined;
    }
    // A private key and its passphrase are secrets even when written as plain strings.
    if (isSecret(text) || secret) redactor.add(text);
    return text;
  };
  if (Array.isArray(tls.ca)) {
    resolved.ca = tls.ca.map((ca, index) => pem(ca, `${at}.ca.${index}`, false));
  } else if (tls.ca !== undefined) resolved.ca = pem(tls.ca, `${at}.ca`, false);
  if (tls.cert !== undefined) resolved.cert = pem(tls.cert, `${at}.cert`, false);
  if (tls.key !== undefined) resolved.key = pem(tls.key, `${at}.key`, true);
  if (tls.passphrase !== undefined) {
    resolved.passphrase = pem(tls.passphrase, `${at}.passphrase`, true);
  }
  if ((tls.cert === undefined) !== (tls.key === undefined)) {
    issues.push({ path: at, message: "a client certificate needs both `cert` and `key`" });
  }
  const reject = read(tls.rejectUnauthorized, `${at}.rejectUnauthorized`);
  if (reject !== undefined) {
    if (typeof reject !== "boolean") {
      issues.push({ path: `${at}.rejectUnauthorized`, message: "must be true or false" });
    } else resolved.rejectUnauthorized = reject;
  }
  return Object.freeze(
    Object.fromEntries(Object.entries(resolved).filter(([, value]) => value !== undefined)),
  ) as ResolvedTls;
}

/** A platform's `proxy`: an http(s) URL, its password registered with the redactor. */
function proxyOption(
  proxy: PlatformConfig["proxy"],
  at: string,
  read: ReturnType<typeof valueReader>,
  issues: ConfigIssue[],
  redactor: Redactor,
): string | Secret | undefined {
  if (proxy === undefined) return undefined;
  const value = read<string | Secret>(proxy as Value<string | Secret>, at);
  if (value === undefined) return undefined;
  if (typeof value !== "string" && !isSecret(value)) {
    issues.push({ path: at, message: "must be a URL or env.secret()" });
    return undefined;
  }
  let url: URL;
  try {
    url = new URL(isSecret(value) ? value.reveal() : value);
  } catch {
    // Never echo the value: it may hold the proxy's password.
    issues.push({ path: at, message: "must be an absolute http(s) URL" });
    return undefined;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    issues.push({ path: at, message: "must be an http:// or https:// proxy URL" });
    return undefined;
  }
  if (isSecret(value)) redactor.add(value);
  if (url.password) redactor.add(decodeURIComponent(url.password)).add(url.password);
  return value;
}

const RETRY_KEYS = new Set([
  "on",
  "times",
  "delayMs",
  "methods",
  "networkErrors",
  "jitter",
  "maxElapsedMs",
]);
const IDEMPOTENT_METHODS = ["GET", "HEAD", "OPTIONS", "PUT", "DELETE"];

function retryOptions(
  retry: RetryOptions | undefined,
  at: string,
  issues: ConfigIssue[],
): ResolvedPlatform["retry"] | undefined {
  if (retry === undefined) return undefined;
  if (typeof retry !== "object" || retry === null) {
    issues.push({ path: at, message: "must be { on, times, delayMs }" });
    return undefined;
  }
  for (const key of Object.keys(retry)) {
    if (!RETRY_KEYS.has(key)) issues.push({ path: `${at}.${key}`, message: "unknown option" });
  }
  const {
    on = [429, 503],
    times = 3,
    delayMs = 1000,
    methods = IDEMPOTENT_METHODS,
    networkErrors = true,
    jitter = true,
    maxElapsedMs,
  } = retry;
  if (typeof jitter !== "boolean") {
    issues.push({ path: `${at}.jitter`, message: "must be true or false" });
  }
  if (maxElapsedMs !== undefined && (typeof maxElapsedMs !== "number" || !(maxElapsedMs > 0))) {
    issues.push({
      path: `${at}.maxElapsedMs`,
      message: "must be a positive number of milliseconds",
    });
  }
  if (!Array.isArray(methods) || methods.some((method) => typeof method !== "string")) {
    issues.push({ path: `${at}.methods`, message: "must be a list of HTTP methods" });
  }
  if (typeof networkErrors !== "boolean") {
    issues.push({ path: `${at}.networkErrors`, message: "must be true or false" });
  }
  if (!Array.isArray(on) || on.some((status) => !Number.isInteger(status))) {
    issues.push({ path: `${at}.on`, message: "must be a list of HTTP statuses" });
  }
  if (!Number.isInteger(times) || times < 1) {
    issues.push({ path: `${at}.times`, message: "must be a whole number above 0" });
  }
  if (typeof delayMs !== "number" || !(delayMs >= 0)) {
    issues.push({ path: `${at}.delayMs`, message: "must be 0 or more milliseconds" });
  }
  return Object.freeze({
    on: Object.freeze(Array.isArray(on) ? [...on] : []),
    times,
    delayMs,
    methods: Object.freeze(
      Array.isArray(methods) ? methods.map((method) => String(method).toUpperCase()) : [],
    ),
    networkErrors,
    jitter,
    ...(maxElapsedMs !== undefined && { maxElapsedMs }),
  });
}

/**
 * Why `url` may not be reached under `allowedHosts`, or `undefined` when it may (or nothing is
 * listed). For a runner's own URLs, such as a browser's `baseURL`.
 */
export function hostProblem(
  url: string,
  allowedHosts: readonly (string | RegExp)[] | undefined,
): string | undefined {
  if (allowedHosts === undefined) return undefined;
  let host: string;
  let withPort: string;
  try {
    const parsed = new URL(url);
    // Lower case, without a trailing dot: `LOCALHOST.` is `localhost`.
    host = parsed.hostname.toLowerCase().replace(/\.$/, "");
    withPort = `${host}:${parsed.port || (parsed.protocol === "https:" ? "443" : "80")}`;
  } catch {
    return `${url} is not a URL allowedHosts can check; nothing runs against it`;
  }
  const allowed = allowedHosts.some((rule) => {
    if (typeof rule !== "string") {
      // A copy without `g` and `y`: those make `test` resume from the last match, so the same
      // host would pass and fail by turns.
      return new RegExp(rule.source, rule.flags.replace(/[gy]/g, "")).test(host);
    }
    const wanted = rule.toLowerCase().replace(/\.$/, "");
    // `localhost:3000` allows that port only; `localhost`, any port.
    return /^(\[[^\]]+\]|[^:]+):\d+$/.test(wanted) ? wanted === withPort : wanted === host;
  });
  return allowed
    ? undefined
    : `${host} is not in allowedHosts (${allowedHosts.map(String).join(", ")}); nothing runs against it`;
}

/** Problems with the keys of `suites`; `web`'s are the web suites' to check. */
function suiteIssues(suites: SuiteDefaults | undefined): ConfigIssue[] {
  if (suites === undefined) return [];
  const oneOf = (names: readonly string[]) =>
    `unknown option (expected one of: ${names.join(", ")})`;
  const issues: ConfigIssue[] = Object.keys(suites)
    .filter((kind) => kind !== "api" && kind !== "web")
    .map((kind) => ({
      path: `suites.${kind}`,
      message: Object.hasOwn(API_DEFAULT_KEYS, kind)
        ? `goes in \`api\`: suites: { api: { ${kind}: … } }`
        : oneOf(["api", "web"]),
    }));
  for (const [key, value] of Object.entries(suites.api ?? {})) {
    const path = `suites.api.${key}`;
    const known = API_DEFAULT_KEYS[key as keyof typeof API_DEFAULT_KEYS];
    if (!known) issues.push({ path, message: oneOf(Object.keys(API_DEFAULT_KEYS)) });
    else if (typeof value === "object" && value !== null) {
      for (const option of Object.keys(value).filter((each) => !known.includes(each))) {
        issues.push({
          path: `${path}.${option}`,
          message: "depends on the resource: give it to the crudSuite it is for",
        });
      }
    } else if (value !== undefined && typeof value !== "boolean") {
      issues.push({ path, message: "must be true, false or its options" });
    }
  }
  return issues;
}
