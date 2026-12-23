import { autoErrors, parseApiError } from "../api-errors/parse.js";
import type { ErrorAdapter } from "../api-errors/types.js";
import {
  type HookRequest,
  hostProblem,
  type RedirectMode,
  type ResolvedPlatform,
} from "../config/config.js";
import { Redactor } from "../secrets/redactor.js";
import { isSecret, REDACTED, reveal, type Secret } from "../secrets/secret.js";
import {
  type AuthContext,
  type AuthRequest,
  type AuthStrategy,
  splitSetCookie,
  type TokenStore,
} from "./auth.js";
import { type KeyCase, toSnakeCase, transformKeys } from "./case.js";
import { HostNotAllowedError, HttpStatusError, ReadOnlyError } from "./errors.js";
import { fetchTransport } from "./fetch-transport.js";
import { describeForm, formFields, hasFile, toFormData } from "./form.js";
import {
  type HttpResponse,
  parseBody,
  type ResponseOptions,
  type SentRequest,
  shapeBody,
} from "./response.js";
import {
  type HttpMethod,
  type Transport,
  type TransportBody,
  TransportError,
  type TransportRequest,
  type TransportResponse,
  type TransportTls,
} from "./transport.js";
import { buildUrl, type Query } from "./url.js";

/** What `HttpClient` takes: the platform, and settings that override the platform's own. */
export interface HttpClientOptions {
  /** The platform to send requests to. */
  readonly platform: ResolvedPlatform;
  /** Defaults to `fetchTransport()`. Runner adapters pass their own. */
  readonly transport?: Transport;
  /**
   * The options below override the platform's own settings from the config.
   * `auth: null` sends requests without the platform's auth strategy.
   */
  readonly auth?: AuthStrategy | null;
  /** How response bodies are unwrapped and re-keyed. */
  readonly response?: ResponseOptions;
  /**
   * Re-keys JSON request bodies before sending, e.g. `"snake"` so tests can write
   * camelCase against a snake_case API. With `"snake"`, query parameter names are re-keyed
   * too (`categoryId` → `category_id`). Defaults to `"preserve"`.
   */
  readonly requestKeys?: KeyCase;
  /**
   * How this API reports errors; fills `response.error`. Defaults to `errorAdapters.auto`
   * (problem+json, then class-validator, then common shapes, then DRF). Name the format when you
   * know it.
   */
  readonly errors?: ErrorAdapter;
  /** Shared redactor, normally `resolvedConfig.redactor`. */
  readonly redactor?: Redactor;
  /** Where logins with `share: "run"` share their token, normally `resolvedConfig.tokens`. */
  readonly tokens?: TokenStore;
  /**
   * Headers sent with every request after the platform's own, before the auth strategy's and a
   * request's own: one test's tenant id or `Accept-Language`. Read on each request, so a test
   * can change them as it goes.
   */
  readonly headers?: Readonly<Record<string, string | Secret>>;
}

/** One request's options: query, body, headers, and the statuses to expect. */
export interface RequestOptions {
  /** Query parameters, added to the URL. */
  readonly query?: Query;
  /** Serialized as JSON, or as multipart when it holds a file (see `multipart`). */
  readonly body?: unknown;
  /**
   * Send `body` as multipart/form-data, nested fields flattened per the platform's
   * `multipart.notation`. Defaults to `true` when `body` holds a `File` or `Blob`.
   */
  readonly multipart?: boolean;
  /** A ready-made multipart body, sent as is. Mutually exclusive with `body`. */
  readonly form?: FormData;
  /** Headers for this request, after the client's own. */
  readonly headers?: Readonly<Record<string, string | Secret>>;
  /** `false` sends the request without the client's auth strategy (to test 401s). */
  readonly auth?: boolean;
  /** Throws `HttpStatusError` unless the response status is one of these. */
  readonly expect?: number | readonly number[];
  /** This request's timeout, in milliseconds, instead of the platform's. */
  readonly timeoutMs?: number;
  /** Which redirects this request follows; the platform's `redirect` otherwise. */
  readonly redirect?: RedirectMode;
  /** `false` never sends it again, whatever the platform's `retry` says: to test a 429 or a 503. */
  readonly retry?: false;
}

type MethodOptions = Omit<RequestOptions, "body">;

/**
 * Sends requests to one platform: builds URLs, applies auth (with re-login on 401),
 * parses and shapes responses, and keeps every secret out of error messages.
 */
export class HttpClient {
  /** The platform requests go to. */
  readonly platform: ResolvedPlatform;
  /** What masks this client's secrets in messages. */
  readonly redactor: Redactor;
  readonly #options: HttpClientOptions;
  readonly #transport: Transport;
  readonly #authContext: AuthContext;

  constructor(options: HttpClientOptions) {
    this.#options = options;
    this.platform = options.platform;
    this.redactor = options.redactor ?? new Redactor();
    for (const value of Object.values(options.platform.headers)) {
      if (isSecret(value)) this.redactor.add(value);
    }
    this.#transport = options.transport ?? fetchTransport();
    this.#authContext = {
      redactor: this.redactor,
      origin: `${options.platform.baseUrl}${options.platform.prefix}`,
      ...(options.tokens && { tokens: options.tokens }),
      send: (request) => this.#authSend(request),
    };
  }

  /** A sign-in request: no auth, JSON or a form, to the platform or an absolute URL. */
  async #authSend(request: AuthRequest): Promise<Awaited<ReturnType<AuthContext["send"]>>> {
    const absolute = /^https?:\/\//i.test(request.path);
    let built = this.#build(
      request.method,
      absolute ? "/" : request.path,
      {
        ...(request.body !== undefined && { body: request.body }),
        ...(request.headers && { headers: request.headers }),
      },
      {},
      "preserve",
    );
    if (absolute) built = { ...built, url: request.path };
    if (request.form) {
      built = {
        ...built,
        headers: { ...built.headers, "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams(request.form).toString(),
      };
    }
    const response = await this.#send(
      built,
      request.followRedirects === false ? "none" : undefined,
    );
    return {
      status: response.status,
      body: parseBody(response),
      headers: response.headers,
      cookies: cookiesOf(response),
    };
  }

  /** A client for the same platform with a different auth strategy, or `null` for none. */
  withAuth(auth: AuthStrategy | null): HttpClient {
    return new HttpClient({ ...this.#options, redactor: this.redactor, auth });
  }

  /**
   * The headers the client's auth strategy adds to a request now, signing in first if it has
   * to; `{}` without one. Hand them to a browser so it starts signed in.
   */
  async authHeaders(): Promise<Readonly<Record<string, string>>> {
    const strategy = this.#auth;
    return strategy ? strategy.headers(this.#authContext) : {};
  }

  get #auth(): AuthStrategy | undefined {
    const auth = this.#options.auth === undefined ? this.platform.auth : this.#options.auth;
    return auth ?? undefined;
  }

  /** Sends a request to `path`, relative to the platform's prefix, and returns the response whatever its status, unless `expect` says otherwise. */
  async request<T = unknown>(
    method: HttpMethod,
    path: string,
    options: RequestOptions = {},
  ): Promise<HttpResponse<T>> {
    if (options.body !== undefined && options.form !== undefined) {
      throw new TypeError("Pass either `body` or `form`, not both.");
    }
    if (this.platform.readOnly && !READ_METHODS.has(method.toUpperCase())) {
      throw new ReadOnlyError(
        `${method} ${path} was not sent: the ${this.platform.name} platform is readOnly, so only GET, HEAD and OPTIONS go out.`,
      );
    }
    const started = performance.now();
    const strategy = options.auth === false ? undefined : this.#auth;
    const redirect = options.redirect ?? this.platform.redirect ?? "same-origin";

    let authHeaders = strategy ? await strategy.headers(this.#authContext) : {};
    const authQuery = strategy?.query ? await strategy.query(this.#authContext) : undefined;
    let request = this.#build(method, path, options, authHeaders, undefined, authQuery);
    let response = await this.#send(request, redirect, options.retry);

    if (response.status === 401 && strategy?.refresh) {
      if (await strategy.refresh(this.#authContext, authHeaders)) {
        authHeaders = await strategy.headers(this.#authContext);
        request = this.#build(method, path, options, authHeaders, undefined, authQuery);
        response = await this.#send(request, redirect, options.retry);
      }
    }

    const raw = parseBody(response);
    const result: HttpResponse<T> = {
      request: this.#sent(request),
      status: response.status,
      ok: response.status >= 200 && response.status < 300,
      headers: response.headers,
      body: shapeBody(
        raw,
        response.status,
        this.#options.response ?? this.platform.response ?? {},
      ) as T,
      raw,
      bytes: response.bytes ?? new TextEncoder().encode(response.body),
      error: parseApiError(
        { status: response.status, headers: response.headers, body: raw },
        this.#options.errors ?? this.platform.errors ?? autoErrors,
      ),
      durationMs: Math.round(performance.now() - started),
      responseMs: this.#took.get(response) ?? 0,
    };

    if (options.expect !== undefined) expectStatus(result, options.expect, this.redactor);
    return result;
  }

  /** Sends a GET to `path`. */
  get<T = unknown>(path: string, options?: MethodOptions) {
    return this.request<T>("GET", path, options);
  }
  /** Sends a DELETE to `path`. */
  delete<T = unknown>(path: string, options?: MethodOptions) {
    return this.request<T>("DELETE", path, options);
  }
  /** Sends a POST to `path` with `body`. */
  post<T = unknown>(path: string, body?: unknown, options?: MethodOptions) {
    return this.request<T>("POST", path, withBody(options, body));
  }
  /** Sends a PUT to `path` with `body`. */
  put<T = unknown>(path: string, body?: unknown, options?: MethodOptions) {
    return this.request<T>("PUT", path, withBody(options, body));
  }
  /** Sends a PATCH to `path` with `body`. */
  patch<T = unknown>(path: string, body?: unknown, options?: MethodOptions) {
    return this.request<T>("PATCH", path, withBody(options, body));
  }

  #build(
    method: HttpMethod,
    path: string,
    options: RequestOptions,
    authHeaders: Readonly<Record<string, string>>,
    keys: KeyCase = this.#options.requestKeys ?? this.platform.requestKeys ?? "preserve",
    authQuery?: Readonly<Record<string, string>>,
  ): TransportRequest {
    const headers: Record<string, string> = { accept: "application/json" };
    const merge = (source: Readonly<Record<string, string | Secret>>) => {
      for (const [name, value] of Object.entries(source)) {
        if (isSecret(value)) this.redactor.add(value);
        headers[name.toLowerCase()] = reveal(value);
      }
    };
    merge(this.platform.headers);
    merge(this.#options.headers ?? {});
    merge(authHeaders);
    merge(options.headers ?? {});

    let body: TransportBody | undefined;
    if (options.form !== undefined) {
      body = options.form;
      // fetch sets the multipart boundary itself.
      delete headers["content-type"];
    } else if (options.body !== undefined && (options.multipart ?? hasFile(options.body))) {
      body = toFormData(transformKeys(options.body, keys), this.platform.multipart?.notation);
      delete headers["content-type"];
    } else if (options.body !== undefined) {
      body = JSON.stringify(transformKeys(options.body, keys));
      headers["content-type"] ??= "application/json";
    }

    const query = queryKeys(options.query, keys);
    const { tls, proxy } = this.platform;
    return {
      method,
      url: buildUrl(
        this.platform.baseUrl,
        this.platform.prefix,
        path,
        authQuery ? { ...query, ...authQuery } : query,
      ),
      headers,
      ...(body !== undefined && { body }),
      timeoutMs: options.timeoutMs ?? this.platform.timeoutMs,
      ...(tls && { tls: revealTls(tls) }),
      ...(proxy !== undefined && { proxy: reveal(proxy) }),
    };
  }

  #sent(request: TransportRequest): SentRequest {
    return sentRequest(request, this.redactor);
  }

  /** How long each response's own request took, for `responseMs`. */
  readonly #took = new WeakMap<TransportResponse, number>();

  async #send(
    request: TransportRequest,
    redirect: RedirectMode = this.platform.redirect ?? "same-origin",
    again?: false,
  ): Promise<TransportResponse> {
    const retry = again === false ? undefined : this.platform.retry;
    const resendable = retry?.methods.includes(request.method.toUpperCase()) ?? false;
    const started = Date.now();
    /** How long to wait before the next try, or `undefined` when no try is left. */
    const nextWait = (
      attempt: number,
      response: Pick<TransportResponse, "headers">,
    ): number | undefined => {
      if (!retry || attempt > retry.times) return undefined;
      const said = response.headers["retry-after"] !== undefined;
      const delay = retryDelay(response, retry.delayMs, attempt);
      // Retry-After is the API's own word; a computed delay is spread out.
      const ms = retry.jitter && !said ? Math.round(delay * (0.5 + Math.random() / 2)) : delay;
      if (retry.maxElapsedMs !== undefined && Date.now() - started + ms > retry.maxElapsedMs) {
        return undefined;
      }
      return ms;
    };
    for (let attempt = 1; ; attempt++) {
      let response: TransportResponse;
      try {
        response = await this.#sendOnce(request, redirect);
      } catch (error) {
        // A refused connection never reached the API, so any method may go again; another
        // network error may have, so only a method that is safe to send twice does.
        const eligible =
          retry?.networkErrors === true &&
          error instanceof TransportError &&
          !error.timedOut &&
          (resendable || connectionRefused(error));
        const ms = eligible ? nextWait(attempt, { headers: {} }) : undefined;
        if (ms === undefined) throw error;
        await wait(ms);
        continue;
      }
      // A 429 refused the request before it ran: any method may go again.
      const eligible =
        retry?.on.includes(response.status) === true && (resendable || response.status === 429);
      const ms = eligible ? nextWait(attempt, response) : undefined;
      if (ms === undefined) return response;
      await wait(ms);
    }
  }

  /**
   * One request, following redirects within its own origin only (unless `redirect` is
   * `"none"`): one to another host could take the credentials and the body (a password, an API
   * key header) somewhere `allowedHosts` never checked, so it comes back as the 3xx it is. Every
   * URL sent to is checked against `allowedHosts`, and the platform's hooks run on each.
   */
  async #sendOnce(request: TransportRequest, redirect: RedirectMode): Promise<TransportResponse> {
    const started = performance.now();
    try {
      let current = request;
      let response = await this.#hop(current);
      for (let hop = 0; redirect === "same-origin" && hop < MAX_REDIRECTS; hop++) {
        const next = redirected(current, response);
        if (!next) break;
        current = next;
        response = await this.#hop(current);
      }
      this.#took.set(response, Math.round(performance.now() - started));
      return response;
    } catch (error) {
      if (error instanceof Error) error.message = this.redactor.redact(error.message);
      throw error;
    }
  }

  /** Sends one request as it is, with the host check and the hooks around it. */
  async #hop(request: TransportRequest): Promise<TransportResponse> {
    const { allowedHosts, hooks } = this.platform;
    const refused = allowedHosts ? hostProblem(request.url, allowedHosts) : undefined;
    if (refused) {
      throw new HostNotAllowedError(`${request.method} ${request.url} was not sent: ${refused}.`);
    }
    let sent = request;
    if (hooks?.onRequest) {
      const added = await hooks.onRequest(hookRequest(request));
      if (added) {
        for (const [name, value] of Object.entries(added)) {
          if (this.redactor.isSensitive(name)) this.redactor.add(value);
        }
        sent = { ...request, headers: { ...request.headers, ...added } };
      }
    }
    const limit = this.platform.maxConcurrency;
    const response = limit
      ? await gateOf(this.platform, limit).run(() => this.#transport.send(sent))
      : await this.#transport.send(sent);
    await hooks?.onResponse?.(
      { status: response.status, headers: response.headers },
      hookRequest(sent),
    );
    return response;
  }
}

const READ_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/** The platform's `tls` with its secrets revealed, for the transport alone. */
function revealTls(tls: NonNullable<ResolvedPlatform["tls"]>): TransportTls {
  return {
    ...(tls.ca !== undefined && {
      ca: Array.isArray(tls.ca) ? tls.ca.map((ca) => reveal(ca)) : reveal(tls.ca as string),
    }),
    ...(tls.cert !== undefined && { cert: reveal(tls.cert) }),
    ...(tls.key !== undefined && { key: reveal(tls.key) }),
    ...(tls.passphrase !== undefined && { passphrase: reveal(tls.passphrase) }),
    ...(tls.rejectUnauthorized !== undefined && { rejectUnauthorized: tls.rejectUnauthorized }),
  };
}

/** Each `Set-Cookie` header of a response, whether the transport kept them apart or joined them. */
function cookiesOf(response: TransportResponse): readonly string[] {
  if (response.cookies) return response.cookies;
  const joined = response.headers["set-cookie"];
  return joined ? splitSetCookie(joined) : [];
}

/**
 * Lets at most `limit` requests be in flight at once; the rest wait their turn. One gate per
 * platform per worker, shared by every client on it.
 */
export class Gate {
  #active = 0;
  readonly #waiting: (() => void)[] = [];
  constructor(readonly limit: number) {}

  async run<T>(task: () => Promise<T>): Promise<T> {
    // A finished request hands its slot straight to the next one waiting, so a request that
    // arrives meanwhile cannot take it too.
    if (this.#active < this.limit) this.#active++;
    else await new Promise<void>((resume) => this.#waiting.push(resume));
    try {
      return await task();
    } finally {
      const next = this.#waiting.shift();
      if (next) next();
      else this.#active--;
    }
  }
}

const gates = new WeakMap<ResolvedPlatform, Gate>();

function gateOf(platform: ResolvedPlatform, limit: number): Gate {
  let gate = gates.get(platform);
  if (!gate) {
    gate = new Gate(limit);
    gates.set(platform, gate);
  }
  return gate;
}

function hookRequest(request: TransportRequest): HookRequest {
  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(request.headers)) headers[name] = String(value);
  return {
    method: request.method,
    url: request.url,
    headers,
    ...(request.body !== undefined && { body: request.body }),
  };
}

const MAX_REDIRECTS = 5;

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** Whether a transport error is a refused connection: the server was not listening. */
function connectionRefused(error: Error): boolean {
  for (let cause: unknown = error; cause instanceof Error; cause = cause.cause) {
    if ((cause as { code?: unknown }).code === "ECONNREFUSED") return true;
    if (/ECONNREFUSED/.test(cause.message)) return true;
  }
  return false;
}

/**
 * The request a redirect asks for, when it stays on the same origin; `undefined` otherwise. 303,
 * and 301 or 302 after anything but GET or HEAD, turn into a GET without a body, as browsers do.
 */
export function redirected(
  request: TransportRequest,
  response: Pick<TransportResponse, "status" | "headers">,
): TransportRequest | undefined {
  if (![301, 302, 303, 307, 308].includes(response.status)) return undefined;
  const location = response.headers.location;
  if (!location) return undefined;
  let target: URL;
  try {
    target = new URL(location, request.url);
  } catch {
    return undefined;
  }
  if (target.origin !== new URL(request.url).origin) return undefined;
  const toGet =
    response.status === 303 ||
    ((response.status === 301 || response.status === 302) &&
      request.method !== "GET" &&
      request.method !== "HEAD");
  if (!toGet) return { ...request, url: target.href };
  const headers = Object.fromEntries(
    Object.entries(request.headers).filter(([name]) => name.toLowerCase() !== "content-type"),
  );
  const { body: _body, ...rest } = request;
  return { ...rest, method: request.method === "HEAD" ? "HEAD" : "GET", headers, url: target.href };
}

/** The longest wait before a retry, whatever `Retry-After` asks. */
const MAX_RETRY_DELAY_MS = 30_000;

/** `Retry-After` in seconds or as a date when the API sends it, else `delayMs` doubled per try. */
export function retryDelay(
  response: Pick<TransportResponse, "headers">,
  delayMs: number,
  attempt: number,
  now = Date.now(),
): number {
  const header = response.headers["retry-after"];
  let wait = delayMs * 2 ** (attempt - 1);
  if (header !== undefined && header.trim() !== "") {
    const seconds = Number(header);
    const at = Date.parse(header);
    if (Number.isFinite(seconds)) wait = seconds * 1000;
    else if (!Number.isNaN(at)) wait = at - now;
  }
  return Math.min(Math.max(wait, 0), MAX_RETRY_DELAY_MS);
}

function withBody(options: MethodOptions | undefined, body: unknown): RequestOptions {
  return body === undefined ? { ...options } : { ...options, body };
}

/**
 * A request as it may be shown in a report: registered secrets masked wherever they appear, and
 * sensitive headers, JSON fields and form fields (`authorization`, `new_password`…) by name.
 * Failure messages, cURL reproductions and request logs are built from it.
 */
export function sentRequest(request: TransportRequest, redactor: Redactor): SentRequest {
  const form =
    request.body instanceof FormData
      ? formFields(request.body, (text, name) =>
          redactor.isSensitive(name) ? REDACTED : redactor.redact(text),
        )
      : undefined;
  const body =
    request.body === undefined
      ? undefined
      : typeof request.body === "string"
        ? redactor.redactBody(request.body)
        : form
          ? describeForm(form)
          : `[${(request.body as Uint8Array).byteLength} bytes]`;
  return {
    method: request.method,
    url: redactor.redact(request.url),
    headers: redactor.redactDeep(request.headers),
    ...(body !== undefined && { body }),
    ...(form && { form }),
  };
}

/** Throws `HttpStatusError` (with secrets masked) unless `response.status` is expected. */
export function expectStatus(
  response: HttpResponse,
  expected: number | readonly number[],
  redactor: Redactor = new Redactor(),
): void {
  const allowed = typeof expected === "number" ? [expected] : expected;
  if (allowed.includes(response.status)) return;
  const body = JSON.stringify(redactor.redactDeep(response.raw), null, 2) ?? "";
  const snippet = body.length > 2000 ? `${body.slice(0, 2000)}…` : body;
  const message = redactor.redact(
    `${response.request.method} ${response.request.url} → ${response.status} (expected ${allowed.join(" or ")})\n${snippet}`,
  );
  throw new HttpStatusError(message, response, allowed);
}

/** Creates an `HttpClient`. */
export function httpClient(options: HttpClientOptions): HttpClient {
  return new HttpClient(options);
}

/**
 * Query parameter names in the wire format: with `"snake"`, `categoryId` is sent as
 * `category_id`; snake_case names, and `price__gte`, are sent as written. Other key cases leave
 * names alone, since `page_size` or `price__gte` must not turn into camelCase.
 */
function queryKeys(query: Query | undefined, keys: KeyCase): Query | undefined {
  if (query === undefined || keys !== "snake") return query;
  return Object.fromEntries(
    Object.entries(query).map(([name, value]) => [toSnakeCase(name), value]),
  );
}
