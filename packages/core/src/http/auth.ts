import { ConfigError, type ConfigIssue } from "../config/config.js";
import { type Value, type ValueReader, valueReader } from "../config/env.js";
import type { Redactor } from "../secrets/redactor.js";
import { isSecret, reveal, type Secret } from "../secrets/secret.js";
import { hostEnv } from "../util/host-env.js";
import { valueAt } from "../util/value-at.js";
import { AuthError } from "./errors.js";

/** What a strategy can do while authenticating: send unauthenticated requests on the same platform. */
export interface AuthContext {
  /**
   * Sends a request without any auth strategy applied: `path` relative to the platform prefix,
   * or an absolute URL (an identity provider's token endpoint), still checked against
   * `allowedHosts`. `body` goes as JSON, `form` as `application/x-www-form-urlencoded`.
   */
  send(request: AuthRequest): Promise<AuthResponse>;
  /** Register every credential or token here so it never shows up in errors or reports. */
  readonly redactor: Redactor;
  /** The platform's base URL and prefix, so a shared token is never used on another API. */
  readonly origin?: string;
  /** Where tokens are shared across the run's workers; set by the Playwright and Vitest packages. */
  readonly tokens?: TokenStore;
}

/** A request a strategy sends while signing in. */
export interface AuthRequest {
  /** The request's method. */
  readonly method: "GET" | "POST";
  /** Relative to the platform prefix (`/auth/login`), or an absolute http(s) URL. */
  readonly path: string;
  /** Sent as JSON. */
  readonly body?: unknown;
  /** Sent as `application/x-www-form-urlencoded` instead of a JSON `body`. */
  readonly form?: Readonly<Record<string, string>>;
  /** Headers to add to the request. */
  readonly headers?: Readonly<Record<string, string>>;
  /** `false` returns a redirect as the 3xx it is, with its cookies. Default: followed. */
  readonly followRedirects?: boolean;
}

/** What a sign-in request answered. */
export interface AuthResponse {
  /** The response's status. */
  readonly status: number;
  /** The parsed body. */
  readonly body: unknown;
  /** Lowercase names. */
  readonly headers?: Readonly<Record<string, string>>;
  /** Each `Set-Cookie` header, as sent. */
  readonly cookies?: readonly string[];
}

/**
 * Shares tokens between the workers of one run, for logins with `share: "run"`.
 * `fileTokenStore()` from `@spectarum/core/node` keeps them in files.
 */
export interface TokenStore {
  /**
   * The token saved under `key`, unless it is `rejected` (the API refused it). Otherwise `login`
   * runs once across every worker, and what it returns is saved for the others. `key` holds the
   * credentials: a store must hash it, never write it.
   */
  obtain(key: string, login: () => Promise<string>, rejected?: string): Promise<string>;
}

/** Who shares a login's token: each worker logs in itself, or the whole run logs in once. */
export type LoginShare = "worker" | "run";

/**
 * Adds credentials to requests. A strategy is shared by every client built from it,
 * so a login strategy logs in once per worker, not once per test.
 */
export interface AuthStrategy {
  /** Names the strategy in messages: `"login"`, `"bearer"`… */
  readonly kind: string;
  /** Headers (lowercase names) to add to the next request. */
  headers(context: AuthContext): Promise<Readonly<Record<string, string>>>;
  /** Query parameters to add to the next request, for keys sent in the URL (`?api_key=`). */
  query?(context: AuthContext): Promise<Readonly<Record<string, string>>>;
  /**
   * Called after a 401 with the headers that were rejected. Resolve `true` to retry the
   * request once with fresh headers. Concurrent calls for the same stale credentials
   * must share one refresh.
   */
  refresh?(context: AuthContext, rejected: Readonly<Record<string, string>>): Promise<boolean>;
  /**
   * Resolves `env()` values in the strategy's options. `resolveConfig` calls it so missing
   * credentials are reported at startup with the rest of the config. Strategies without
   * `env()` values don't need it.
   */
  bind?(read: ValueReader, path: string): AuthStrategy;
}

type Credential = string | Secret;

/**
 * Wraps a strategy whose options may hold `env()` values. Bound by `resolveConfig`;
 * used unbound, it resolves from `process.env` on first use and throws `ConfigError`.
 */
function bindable(
  kind: string,
  resolve: (read: ValueReader, path: string) => AuthStrategy | undefined,
): AuthStrategy {
  let lazy: AuthStrategy | undefined;
  const concrete = (): AuthStrategy => {
    if (lazy) return lazy;
    const issues: ConfigIssue[] = [];
    const strategy = resolve(valueReader(hostEnv(), issues), "auth");
    if (!strategy || issues.length > 0) throw new ConfigError(issues);
    lazy = strategy;
    return strategy;
  };
  const self: AuthStrategy = {
    kind,
    headers: (context) => concrete().headers(context),
    query: async (context) => (await concrete().query?.(context)) ?? {},
    refresh: async (context, rejected) => (await concrete().refresh?.(context, rejected)) ?? false,
    // When a value is missing, `read` has recorded the problem and resolveConfig throws.
    bind: (read, path) => resolve(read, path) ?? self,
  };
  return self;
}

/** A fixed token: `Authorization: Bearer <token>`. */
export function bearer(token: Value<Credential>): AuthStrategy {
  return bindable("bearer", (read, path) => {
    const value = read(token, `${path}.token`);
    return value === undefined
      ? undefined
      : staticHeader("bearer", "authorization", value, "Bearer ");
  });
}

/** Where an API key goes: a header's name, or `{ query: "api_key" }` for a query parameter. */
export type ApiKeyPlace = string | { readonly query: string };

/**
 * A fixed key in a header of your choice, e.g. `apiKey("X-Api-Key", env.secret("PARTNER_KEY"))`,
 * or in a query parameter: `apiKey({ query: "api_key" }, env.secret("MAPS_KEY"))`. The key is
 * masked in every URL, log and report.
 */
export function apiKey(place: ApiKeyPlace, key: Value<Credential>): AuthStrategy {
  if (typeof place === "object" && place !== null) {
    if (typeof place.query !== "string" || place.query === "") {
      throw new TypeError("auth.apiKey: `query` must name the query parameter, e.g. `api_key`.");
    }
    return bindable("api-key", (read, path) => {
      const value = read(key, `${path}.key`);
      if (value === undefined) return undefined;
      return {
        kind: "api-key",
        async headers(context) {
          context.redactor.add(value);
          return {};
        },
        async query(context) {
          context.redactor.add(value);
          return { [place.query]: reveal(value) };
        },
      };
    });
  }
  return bindable("api-key", (read, path) => {
    const value = read(key, `${path}.key`);
    return value === undefined
      ? undefined
      : staticHeader("api-key", place.toLowerCase(), value, "");
  });
}

/**
 * HTTP Basic auth: `Authorization: Basic <base64(username:password)>`, e.g.
 * `basic(env("STAGING_USER"), env.secret("STAGING_PASSWORD"))`. The password and the encoded
 * pair are masked everywhere.
 */
export function basic(username: Value<Credential>, password: Value<Credential>): AuthStrategy {
  return bindable("basic", (read, path) => {
    const user = read(username, `${path}.username`);
    const pass = read(password, `${path}.password`);
    if (user === undefined || pass === undefined) return undefined;
    return {
      kind: "basic",
      async headers(context) {
        const pair = `${reveal(user)}:${reveal(pass)}`;
        const encoded = btoa(String.fromCharCode(...new TextEncoder().encode(pair)));
        context.redactor.add(pass).add(encoded);
        return { authorization: `Basic ${encoded}` };
      },
    };
  });
}

function staticHeader(
  kind: string,
  header: string,
  value: Credential,
  prefix: string,
): AuthStrategy {
  return {
    kind,
    async headers(context) {
      context.redactor.add(value);
      return { [header]: `${prefix}${reveal(value)}` };
    },
  };
}

/** Where a token is in a response: a dotted path such as `data.token`, or a function that returns it. */
export type TokenLocator = string | ((body: unknown) => unknown);

/** What `auth.login` takes: where to log in, with what, and where the token is in the answer. */
export interface LoginOptions {
  /** Login endpoint, relative to the platform prefix, e.g. `/auth/login`. */
  readonly path: string;
  /** Sent as the JSON body. Secrets are revealed only on the wire. */
  readonly credentials: Readonly<Record<string, Value<Credential> | number | boolean>>;
  /**
   * Where the token is in the login response: a dotted path such as `data.token`, or a
   * function. By default the common shapes are tried: `access_token`, `accessToken`,
   * `token`, `access`, each also under `data`.
   */
  readonly token?: TokenLocator;
  /** Header that carries the token. Defaults to `authorization`. */
  readonly header?: string;
  /** Prefix before the token. Defaults to `Bearer`; use `""` for none. */
  readonly scheme?: string;
  /**
   * Who logs in. `"worker"` (the default): each worker logs in once and keeps its own token.
   * `"run"`: the first worker to need a token logs in, the others reuse it, and a 401 makes one
   * worker log in again for all. For APIs that rate-limit logins or make them slow (single
   * sign-on); the token is kept in a file only the current user can read until the run ends.
   * Without a runner (a plain script) it works as `"worker"`.
   */
  readonly share?: LoginShare;
  /**
   * Signs in again this long (in milliseconds) before the token expires, instead of waiting for
   * a 401: for APIs that answer an expired token with 403, or tests that must not see a failed
   * request. The expiry comes from the response's `expiresIn` (seconds), else from the token's
   * own `exp` when it is a JWT. Left out, a token is replaced only after a 401.
   */
  readonly refreshBeforeMs?: number;
  /**
   * Where the token's lifetime, in seconds, is in the response: a dotted path or a function.
   * Defaults to `expires_in` or `expiresIn`, each also under `data`.
   */
  readonly expiresIn?: TokenLocator;
}

const DEFAULT_EXPIRY_PATHS = ["expires_in", "expiresIn"].flatMap((key) => [key, `data.${key}`]);

/** A token, and when it stops working (epoch ms), when the API says. */
interface Grant {
  readonly token: string;
  readonly expiresAt?: number;
}

/**
 * When a token expires, in epoch milliseconds: the response's lifetime in seconds
 * (`expires_in`), else the `exp` claim of a JWT; `undefined` when neither says.
 */
export function tokenExpiry(
  token: string,
  body: unknown,
  locator?: TokenLocator,
  now: number = Date.now(),
): number | undefined {
  const lifetime = Number(locateToken(body, locator ?? undefined, DEFAULT_EXPIRY_PATHS));
  if (body !== undefined && Number.isFinite(lifetime) && lifetime > 0) return now + lifetime * 1000;
  return jwtExpiry(token);
}

/** The `exp` claim of a JWT, in epoch milliseconds, or `undefined` for anything else. */
export function jwtExpiry(token: string): number | undefined {
  const parts = token.split(".");
  if (parts.length !== 3 || !parts[1]) return undefined;
  try {
    const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
    const json = new TextDecoder().decode(Uint8Array.from(atob(padded), (c) => c.charCodeAt(0)));
    const exp = (JSON.parse(json) as { exp?: unknown }).exp;
    return typeof exp === "number" && Number.isFinite(exp) ? exp * 1000 : undefined;
  } catch {
    return undefined;
  }
}

const DEFAULT_TOKEN_PATHS = ["access_token", "accessToken", "token", "access"].flatMap((key) => [
  key,
  `data.${key}`,
]);

/**
 * Logs in on first use, caches the token, and logs in again (once, shared by all
 * in-flight requests) when the API answers 401 because the token expired or was revoked.
 */
export function login(options: LoginOptions): AuthStrategy {
  return bindable("login", (read, path) => {
    const credentials: Record<string, Credential | number | boolean> = {};
    let complete = true;
    for (const [key, value] of Object.entries(options.credentials)) {
      const resolved = read<Credential | number | boolean>(value, `${path}.credentials.${key}`);
      if (resolved === undefined) complete = false;
      else credentials[key] = resolved;
    }
    return complete ? loginStrategy({ ...options, credentials }) : undefined;
  });
}

interface ResolvedLoginOptions extends Omit<LoginOptions, "credentials"> {
  readonly credentials: Readonly<Record<string, Credential | number | boolean>>;
}

function loginStrategy(options: ResolvedLoginOptions): AuthStrategy {
  return tokenStrategy(
    "login",
    options,
    (context) => performLogin(context, options),
    (context) => shareKey(context, options.path, options.credentials),
  );
}

/** How a strategy that signs in for a token sends it, who shares it, and when it is renewed. */
type TokenSettings = Pick<
  LoginOptions,
  "header" | "scheme" | "share" | "refreshBeforeMs" | "expiresIn"
>;

/**
 * Signs in on first use with `perform`, caches the token, and signs in again (once, shared by
 * all in-flight requests) on a 401. With `share: "run"`, the run signs in once under `key`.
 */
function tokenStrategy(
  kind: string,
  options: TokenSettings,
  perform: (context: AuthContext) => Promise<Grant>,
  key: (context: AuthContext) => string,
): AuthStrategy {
  const header = (options.header ?? "authorization").toLowerCase();
  const scheme = options.scheme ?? "Bearer";
  const ahead = options.refreshBeforeMs;
  let current: Grant | undefined;
  let pending: Promise<Grant> | undefined;
  if (options.share !== undefined && options.share !== "worker" && options.share !== "run") {
    throw new TypeError(
      `auth.${kind}: share must be "worker" or "run", got ${JSON.stringify(options.share)}.`,
    );
  }
  if (ahead !== undefined && (typeof ahead !== "number" || !(ahead >= 0))) {
    throw new TypeError(
      `auth.${kind}: refreshBeforeMs must be 0 or more milliseconds, got ${JSON.stringify(ahead)}.`,
    );
  }

  const format = (token: string) => (scheme ? `${scheme} ${token}` : token);
  /** Whether the token is within `refreshBeforeMs` of expiring. */
  const expiring = (grant: Grant) =>
    ahead !== undefined && grant.expiresAt !== undefined && Date.now() >= grant.expiresAt - ahead;

  /** Logs in, or with `share: "run"`, takes the run's token unless it is the one rejected. */
  const fetchToken = async (context: AuthContext, rejected?: string): Promise<Grant> => {
    const store = options.share === "run" ? context.tokens : undefined;
    if (!store) return perform(context);
    let fresh: Grant | undefined;
    const token = await store.obtain(
      key(context),
      async () => {
        fresh = await perform(context);
        return fresh.token;
      },
      rejected,
    );
    context.redactor.add(token);
    if (fresh?.token === token) return fresh;
    // Another worker signed in: only a JWT says when its token expires.
    const expiresAt = jwtExpiry(token);
    return expiresAt === undefined ? { token } : { token, expiresAt };
  };

  const obtain = (context: AuthContext, rejected?: string): Promise<Grant> => {
    pending ??= fetchToken(context, rejected)
      .then((grant) => {
        current = grant;
        return grant;
      })
      .finally(() => {
        pending = undefined;
      });
    return pending;
  };

  return {
    kind,
    async headers(context) {
      if (current !== undefined && expiring(current)) {
        // Renewed before the API refuses it; the stale token is the one the run must replace.
        const stale = current.token;
        current = undefined;
        await obtain(context, stale);
      }
      const grant = current ?? (await obtain(context));
      return { [header]: format(grant.token) };
    },
    async refresh(context, rejected) {
      const used = rejected[header];
      // Another request already replaced the token that was rejected: just retry.
      if (current !== undefined && used !== format(current.token)) return true;
      const stale = current?.token;
      current = undefined;
      await obtain(context, stale);
      return true;
    },
  };
}

/** What identifies a shared token: the API and everything sent to log in. Stores hash it. */
function shareKey(
  context: AuthContext,
  path: string,
  sent: Readonly<Record<string, Credential | number | boolean>>,
): string {
  const credentials = Object.fromEntries(
    Object.entries(sent)
      .map(([key, value]) => [key, isSecret(value) ? value.reveal() : value] as const)
      .sort(([a], [b]) => a.localeCompare(b)),
  );
  return JSON.stringify([context.origin ?? "", path, credentials]);
}

function performLogin(context: AuthContext, options: ResolvedLoginOptions): Promise<Grant> {
  return postForToken(context, options.path, options.credentials, options);
}

/** Posts `values` to `path` and finds the token, and when it expires, in the answer. */
async function postForToken(
  context: AuthContext,
  path: string,
  values: Readonly<Record<string, Credential | number | boolean>>,
  options: Pick<LoginOptions, "token" | "expiresIn">,
): Promise<Grant> {
  const response = await post(context, path, values, "Login");
  const grant = grantOf(response.body, path, options);
  context.redactor.add(grant.token);
  return grant;
}

/** The token in a sign-in answer, registered with the redactor, and when it expires. */
function grantOf(
  body: unknown,
  path: string,
  options: Pick<LoginOptions, "token" | "expiresIn">,
): Grant {
  const locator = options.token;
  const token = locateToken(body, locator);
  if (typeof token !== "string" || token === "") {
    const where =
      typeof locator === "string"
        ? `"${locator}"`
        : locator
          ? "the token function"
          : `any of ${DEFAULT_TOKEN_PATHS.join(", ")}`;
    throw new AuthError(
      `Login at ${path} succeeded but no token was found at ${where}. Set \`token\` to where your API returns it.`,
    );
  }
  const expiresAt = tokenExpiry(token, body, options.expiresIn);
  return expiresAt === undefined ? { token } : { token, expiresAt };
}

/** Posts values as JSON, secrets revealed only on the wire; a non-2xx answer throws. */
async function post(
  context: AuthContext,
  path: string,
  values: Readonly<Record<string, Credential | number | boolean>>,
  what: string,
): Promise<{ readonly status: number; readonly body: unknown }> {
  const body: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(values)) {
    // Secrets always; plain strings only under sensitive keys such as `password`.
    if (isSecret(value) || (typeof value === "string" && context.redactor.isSensitive(key))) {
      context.redactor.add(value);
    }
    body[key] = isSecret(value) ? value.reveal() : value;
  }
  const response = await context.send({ method: "POST", path, body });
  if (response.status < 200 || response.status >= 300) {
    const detail = JSON.stringify(context.redactor.redactDeep(response.body)) ?? "";
    throw new AuthError(`${what} at ${path} failed with ${response.status}: ${detail}`);
  }
  return response;
}

function locateToken(
  body: unknown,
  locator: TokenLocator | undefined,
  defaults: readonly string[] = DEFAULT_TOKEN_PATHS,
): unknown {
  if (typeof locator === "function") return locator(body);
  const paths = locator === undefined ? defaults : [locator];
  for (const path of paths) {
    const value = valueAt(body, path);
    if (value !== undefined) return value;
  }
  return undefined;
}

type BodyValues = Readonly<Record<string, Value<Credential> | number | boolean>>;

/** What `auth.otp` takes: how to ask for a one-time code, read it, and exchange it for a token. */
export interface OtpOptions extends TokenSettings {
  /**
   * Asks the API to send a code: `{ path: "/auth/otp/send", body: { phone: env("PHONE") } }`.
   * Leave it out when no code is requested first (an authenticator app).
   */
  readonly send?: { readonly path: string; readonly body: BodyValues };
  /**
   * The code: a fixed one the API accepts for test accounts (`env.secret("OTP_CODE")`), or a
   * function that reads it (a test inbox, a dev-only endpoint), given what `send` answered.
   */
  readonly code:
    | Value<Credential>
    | ((sent: {
        readonly body: unknown;
        readonly send: AuthContext["send"];
      }) => Promise<string> | string);
  /**
   * Trades the code for the token: `{ path: "/auth/otp/verify", body: { phone } }`. The code
   * is added to the body as `codeField` (default `code`).
   */
  readonly verify: {
    readonly path: string;
    readonly body: BodyValues;
    readonly codeField?: string;
  };
  /** Where the token is in the verify response; see `login`'s `token`. */
  readonly token?: TokenLocator;
}

/**
 * Signs in with a one-time code: asks the API to send one (`send`), gets it (`code`), and trades
 * it for a token (`verify`). Cached, refreshed on a 401 and shareable like `login`; each sign-in
 * asks for a new code.
 *
 * @example
 * auth.otp({
 *   send: { path: "/auth/otp/send", body: { phone: env("CUSTOMER_PHONE") } },
 *   code: env.secret("OTP_CODE"),
 *   verify: { path: "/auth/otp/verify", body: { phone: env("CUSTOMER_PHONE") } },
 *   share: "run",
 * })
 */
export function otp(options: OtpOptions): AuthStrategy {
  return bindable("otp", (read, path) => {
    let complete = true;
    const values = (body: BodyValues, at: string) => {
      const out: Record<string, Credential | number | boolean> = {};
      for (const [key, value] of Object.entries(body)) {
        const resolved = read<Credential | number | boolean>(value, `${at}.${key}`);
        if (resolved === undefined) complete = false;
        else out[key] = resolved;
      }
      return out;
    };
    const send = options.send && {
      path: options.send.path,
      body: values(options.send.body, `${path}.send.body`),
    };
    const verify = values(options.verify.body, `${path}.verify.body`);
    const fixed =
      typeof options.code === "function"
        ? undefined
        : read<Credential>(options.code, `${path}.code`);
    if (typeof options.code !== "function" && fixed === undefined) complete = false;
    if (!complete) return undefined;
    const codeField = options.verify.codeField ?? "code";
    return tokenStrategy(
      "otp",
      options,
      async (context) => {
        const sent = send ? await post(context, send.path, send.body, "Sending a code") : undefined;
        const code =
          typeof options.code === "function"
            ? await options.code({ body: sent?.body, send: context.send })
            : reveal(fixed as Credential);
        context.redactor.add(code);
        return postForToken(
          context,
          options.verify.path,
          { ...verify, [codeField]: code },
          options,
        );
      },
      (context) => shareKey(context, options.verify.path, verify),
    );
  });
}

/** What `auth.oauth2ClientCredentials` takes: the token endpoint and the client's credentials. */
export interface OAuth2ClientCredentialsOptions
  extends Pick<TokenSettings, "header" | "scheme" | "share" | "expiresIn"> {
  /**
   * The token endpoint: an absolute URL (an identity provider such as Keycloak, Auth0 or Entra
   * ID), or a path relative to the platform prefix. Its host must pass `allowedHosts`.
   */
  readonly tokenUrl: Value<string>;
  /** The client's id. */
  readonly clientId: Value<Credential>;
  /** The client's secret. Masked everywhere. */
  readonly clientSecret: Value<Credential>;
  /** Space-separated scopes, or a list: `["orders.read", "orders.write"]`. */
  readonly scope?: Value<string> | readonly string[];
  /** Further form fields some providers ask for: `{ audience: "https://api.example" }`. */
  readonly params?: Readonly<Record<string, Value<string>>>;
  /**
   * How the client authenticates: `"body"` (default) sends `client_id` and `client_secret` as
   * form fields; `"basic"` sends them as HTTP Basic auth (`client_secret_basic`).
   */
  readonly clientAuth?: "body" | "basic";
  /**
   * Fetches a new token this long (ms) before the current one expires, by its `expires_in`.
   * Defaults to 30 000; a 401 still fetches a new one.
   */
  readonly refreshBeforeMs?: number;
}

/**
 * OAuth 2.0 client credentials (machine to machine): posts `grant_type=client_credentials` to the
 * token endpoint, sends the access token as a bearer token, and fetches a new one before it
 * expires (`expires_in`) or after a 401. The client secret, the token and the encoded pair are
 * masked everywhere.
 *
 * @example
 * auth.oauth2ClientCredentials({
 *   tokenUrl: env.url("TOKEN_URL"),
 *   clientId: env("CLIENT_ID"),
 *   clientSecret: env.secret("CLIENT_SECRET"),
 *   scope: ["orders.read", "orders.write"],
 * })
 */
export function oauth2ClientCredentials(options: OAuth2ClientCredentialsOptions): AuthStrategy {
  const clientAuth = options.clientAuth ?? "body";
  if (clientAuth !== "body" && clientAuth !== "basic") {
    throw new TypeError(
      `auth.oauth2ClientCredentials: clientAuth must be "body" or "basic", got ${JSON.stringify(clientAuth)}.`,
    );
  }
  return bindable("oauth2", (read, path) => {
    const tokenUrl = read(options.tokenUrl, `${path}.tokenUrl`);
    const id = read(options.clientId, `${path}.clientId`);
    const secret = read(options.clientSecret, `${path}.clientSecret`);
    const scope = Array.isArray(options.scope)
      ? options.scope.join(" ")
      : read(options.scope as Value<string> | undefined, `${path}.scope`);
    const params: Record<string, string> = {};
    let complete = tokenUrl !== undefined && id !== undefined && secret !== undefined;
    for (const [name, value] of Object.entries(options.params ?? {})) {
      const resolved = read(value, `${path}.params.${name}`);
      if (resolved === undefined) complete = false;
      else params[name] = resolved;
    }
    if (!complete) return undefined;
    const url = tokenUrl as string;
    return tokenStrategy(
      "oauth2",
      { ...options, refreshBeforeMs: options.refreshBeforeMs ?? 30_000 },
      async (context) => {
        const clientId = reveal(id as Credential);
        const clientSecret = reveal(secret as Credential);
        context.redactor.add(secret as Credential);
        const form: Record<string, string> = {
          grant_type: "client_credentials",
          ...(scope && { scope }),
          ...params,
        };
        const headers: Record<string, string> = {};
        if (clientAuth === "basic") {
          // RFC 6749 §2.3.1: each part form-encoded before the pair is base64-encoded.
          const pair = `${encodeURIComponent(clientId)}:${encodeURIComponent(clientSecret)}`;
          const encoded = btoa(String.fromCharCode(...new TextEncoder().encode(pair)));
          context.redactor.add(encoded);
          headers.authorization = `Basic ${encoded}`;
        } else {
          form.client_id = clientId;
          form.client_secret = clientSecret;
        }
        const response = await context.send({ method: "POST", path: url, form, headers });
        if (response.status < 200 || response.status >= 300) {
          const detail = JSON.stringify(context.redactor.redactDeep(response.body)) ?? "";
          throw new AuthError(
            `Token request at ${context.redactor.redact(url)} failed with ${response.status}: ${detail}`,
          );
        }
        const grant = grantOf(response.body, url, { token: "access_token", ...options });
        context.redactor.add(grant.token);
        return grant;
      },
      (context) =>
        JSON.stringify([
          context.origin ?? "",
          url,
          reveal(id as Credential),
          reveal(secret as Credential),
          scope ?? "",
          params,
        ]),
    );
  });
}

/** Where a session's CSRF token comes from, and the header that carries it back. */
export interface CsrfOptions {
  /** The header the API wants it in: `"X-CSRFToken"`, `"X-XSRF-TOKEN"`. */
  readonly header: string;
  /** The cookie that holds it: `"csrftoken"` (Django), `"XSRF-TOKEN"` (Laravel, Angular). */
  readonly cookie?: string;
  /** Or where the login response's body holds it: `"csrfToken"`, or a function. */
  readonly body?: TokenLocator;
  /**
   * A page to GET first, for APIs that set the CSRF cookie before they accept a login (Django's
   * `/auth/csrf/`, Laravel Sanctum's `/sanctum/csrf-cookie`): relative to the prefix, or absolute.
   */
  readonly from?: string;
}

/** What `auth.cookieSession` takes: where to log in, with what, and the CSRF token the API expects. */
export interface CookieSessionOptions {
  /** The login endpoint, relative to the platform prefix: `/auth/login/`. */
  readonly path: string;
  /** Sent as the body. Secrets are revealed only on the wire. */
  readonly credentials: BodyValues;
  /** Send the credentials as `application/x-www-form-urlencoded` (a classic login form). */
  readonly form?: boolean;
  /** For APIs that check a CSRF token on writes; sent with every request after login. */
  readonly csrf?: CsrfOptions;
  /** Who logs in: each worker, or once for the run. See `auth.login`. */
  readonly share?: LoginShare;
}

/** The cookies (and CSRF token) a cookie session sends. */
interface SessionState {
  readonly cookies: Readonly<Record<string, string>>;
  readonly csrf?: string;
}

/**
 * Cookie sessions: posts the credentials to a login endpoint, keeps the `Set-Cookie` it answers
 * (a redirect's too), and sends them back as `Cookie` on every request, with the CSRF token in its
 * header when the API checks one. Signs in again after a 401. Cookie values and the CSRF token
 * are masked everywhere.
 *
 * @example
 * auth.cookieSession({
 *   path: "/auth/login/",
 *   credentials: { username: env("ADMIN_USER"), password: env.secret("ADMIN_PASSWORD") },
 *   csrf: { from: "/auth/csrf/", cookie: "csrftoken", header: "X-CSRFToken" },
 * })
 */
export function cookieSession(options: CookieSessionOptions): AuthStrategy {
  if (options.share !== undefined && options.share !== "worker" && options.share !== "run") {
    throw new TypeError(
      `auth.cookieSession: share must be "worker" or "run", got ${JSON.stringify(options.share)}.`,
    );
  }
  const csrf = options.csrf;
  if (csrf !== undefined) {
    if (typeof csrf.header !== "string" || csrf.header === "") {
      throw new TypeError(
        "auth.cookieSession: csrf.header must name the header, e.g. X-CSRFToken.",
      );
    }
    if (csrf.cookie === undefined && csrf.body === undefined) {
      throw new TypeError("auth.cookieSession: csrf needs `cookie` or `body`: where the token is.");
    }
  }
  return bindable("cookie-session", (read, path) => {
    const credentials: Record<string, Credential | number | boolean> = {};
    let complete = true;
    for (const [key, value] of Object.entries(options.credentials)) {
      const resolved = read<Credential | number | boolean>(value, `${path}.credentials.${key}`);
      if (resolved === undefined) complete = false;
      else credentials[key] = resolved;
    }
    if (!complete) return undefined;
    let current: SessionState | undefined;
    let pending: Promise<SessionState> | undefined;

    const perform = async (context: AuthContext): Promise<SessionState> => {
      const jar: Record<string, string> = {};
      const keep = (cookies: readonly string[] | undefined) => {
        for (const [name, value] of Object.entries(parseSetCookies(cookies ?? []))) {
          jar[name] = value;
          context.redactor.add(value);
        }
      };
      const cookieHeader = () =>
        Object.entries(jar)
          .map(([name, value]) => `${name}=${value}`)
          .join("; ");
      if (csrf?.from) {
        const primed = await context.send({
          method: "GET",
          path: csrf.from,
          followRedirects: false,
        });
        keep(primed.cookies);
      }
      const before = csrf?.cookie ? jar[csrf.cookie] : undefined;
      const body: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(credentials)) {
        if (isSecret(value) || (typeof value === "string" && context.redactor.isSensitive(key))) {
          context.redactor.add(value);
        }
        body[key] = isSecret(value) ? value.reveal() : value;
      }
      const headers: Record<string, string> = {
        ...(Object.keys(jar).length > 0 && { cookie: cookieHeader() }),
        ...(csrf && before !== undefined && { [csrf.header.toLowerCase()]: before }),
      };
      const response = await context.send({
        method: "POST",
        path: options.path,
        ...(options.form
          ? { form: Object.fromEntries(Object.entries(body).map(([k, v]) => [k, String(v)])) }
          : { body }),
        headers,
        followRedirects: false,
      });
      // A form login answers with a redirect; anything else but 2xx is a refusal.
      if (response.status < 200 || response.status >= 400) {
        const detail = JSON.stringify(context.redactor.redactDeep(response.body)) ?? "";
        throw new AuthError(`Login at ${options.path} failed with ${response.status}: ${detail}`);
      }
      keep(response.cookies);
      if (Object.keys(jar).length === 0) {
        throw new AuthError(
          `Login at ${options.path} succeeded but set no cookie. auth.session keeps the session cookie the login answers with; for a token in the body use auth.login.`,
        );
      }
      let token: unknown = csrf?.cookie ? jar[csrf.cookie] : undefined;
      if (csrf?.body !== undefined) token = locateToken(response.body, csrf.body) ?? token;
      if (csrf && (typeof token !== "string" || token === "")) {
        throw new AuthError(
          `Login at ${options.path} gave no CSRF token ${csrf.cookie ? `in the ${csrf.cookie} cookie` : "in its body"}. Check \`csrf\`.`,
        );
      }
      if (typeof token === "string") context.redactor.add(token);
      return typeof token === "string" ? { cookies: jar, csrf: token } : { cookies: jar };
    };

    const fetchState = async (context: AuthContext, rejected?: string): Promise<SessionState> => {
      const store = options.share === "run" ? context.tokens : undefined;
      if (!store) return perform(context);
      const saved = await store.obtain(
        shareKey(context, options.path, credentials),
        async () => JSON.stringify(await perform(context)),
        rejected,
      );
      const state = JSON.parse(saved) as SessionState;
      for (const value of Object.values(state.cookies)) context.redactor.add(value);
      if (state.csrf) context.redactor.add(state.csrf);
      return state;
    };

    const obtain = (context: AuthContext, rejected?: string): Promise<SessionState> => {
      pending ??= fetchState(context, rejected)
        .then((state) => {
          current = state;
          return state;
        })
        .finally(() => {
          pending = undefined;
        });
      return pending;
    };

    const headersOf = (state: SessionState): Record<string, string> => ({
      cookie: Object.entries(state.cookies)
        .map(([name, value]) => `${name}=${value}`)
        .join("; "),
      ...(csrf && state.csrf !== undefined && { [csrf.header.toLowerCase()]: state.csrf }),
    });

    return {
      kind: "cookie-session",
      async headers(context) {
        return headersOf(current ?? (await obtain(context)));
      },
      async refresh(context, rejected) {
        if (current !== undefined && rejected.cookie !== headersOf(current).cookie) return true;
        const stale = current && JSON.stringify(current);
        current = undefined;
        await obtain(context, stale);
        return true;
      },
    };
  });
}

/**
 * The name and value of each `Set-Cookie` header: `sessionid=abc; Path=/; HttpOnly` gives
 * `{ sessionid: "abc" }`. A cookie the server deletes (`Max-Age=0`, or empty) is left out.
 */
export function parseSetCookies(headers: readonly string[]): Record<string, string> {
  const cookies: Record<string, string> = {};
  for (const header of headers) {
    const [pair = "", ...attributes] = header.split(";");
    const at = pair.indexOf("=");
    if (at <= 0) continue;
    const name = pair.slice(0, at).trim();
    const value = pair.slice(at + 1).trim();
    const expired = attributes.some((attribute) => /^\s*max-age\s*=\s*0\s*$/i.test(attribute));
    if (value === "" || expired) continue;
    cookies[name] = value;
  }
  return cookies;
}

/**
 * Splits a `Set-Cookie` header that a transport joined with commas (as `Headers.get` does) into
 * its cookies, leaving the commas inside `Expires` dates alone.
 */
export function splitSetCookie(joined: string): string[] {
  return joined
    .split(/,(?=\s*[!#$%&'*+.^_`|~0-9A-Za-z-]+=)/)
    .map((part) => part.trim())
    .filter((part) => part !== "");
}

/** The built-in sign-in strategies for a platform's `auth`: `bearer`, `apiKey`, `basic`, `login`, `otp`, `oauth2ClientCredentials` and `cookieSession`. Implement `AuthStrategy` for anything else. */
export const auth = {
  bearer,
  apiKey,
  basic,
  login,
  otp,
  oauth2ClientCredentials,
  cookieSession,
} as const;
