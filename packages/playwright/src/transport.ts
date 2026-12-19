import type { APIRequestContext } from "@playwright/test";
import {
  type Transport,
  TransportError,
  type TransportRequest,
  type TransportResponse,
} from "@spectarum/core";

/**
 * Sends Spectarum's requests through a Playwright request context, so every call shows in the
 * trace viewer and the HTML report, credentials included: Playwright records each request
 * whole. The fixtures use it only with `traceRequests: true`.
 *
 * @example
 * const session = createSession(config, resources, { transport: playwrightTransport(request) });
 */
export function playwrightTransport(context: APIRequestContext): Transport {
  return { send: (request) => send(context, request) };
}

/** One request a test sent, with what came back, kept for its request log. */
export interface RecordedExchange {
  /** As sent: secrets in clear. Mask it before it leaves the worker (`requestLog` does). */
  readonly request: TransportRequest;
  readonly response?: TransportResponse;
  /** Why no response came: a network failure or a timeout. */
  readonly error?: unknown;
  readonly durationMs: number;
}

/** What a test sends through, and where its requests are recorded. */
export interface TestTransport {
  /** Sends the test's requests; the worker's transport when omitted. */
  readonly via?: Transport;
  /** Receives every request the test sends, and its outcome. */
  readonly log?: RecordedExchange[];
}

/**
 * A transport that sends through whichever transport is current: the running test's, or the
 * worker's own between tests (worker setup and teardown), and records what each test sends.
 * A worker runs one test at a time, so one slot is enough.
 */
export class SwitchingTransport implements Transport {
  readonly #fallback: Transport;
  #current: TestTransport | undefined;

  constructor(fallback: Transport) {
    this.#fallback = fallback;
  }

  /** Sends and records as `test` says until the returned function is called. */
  use(test: TestTransport): () => void {
    this.#current = test;
    return () => {
      if (this.#current === test) this.#current = undefined;
    };
  }

  /** Sends `request` through the running test's transport, or the worker's, and records it for the test. */
  async send(request: TransportRequest): Promise<TransportResponse> {
    const test = this.#current;
    const started = performance.now();
    const durationMs = () => Math.round(performance.now() - started);
    try {
      const response = await (test?.via ?? this.#fallback).send(request);
      test?.log?.push({ request, response, durationMs: durationMs() });
      return response;
    } catch (error) {
      test?.log?.push({ request, error, durationMs: durationMs() });
      throw error;
    }
  }
}

async function send(
  context: APIRequestContext,
  request: TransportRequest,
): Promise<TransportResponse> {
  const { body } = request;
  if (request.tls !== undefined || request.proxy !== undefined) {
    // A request context has one TLS and proxy setting for all; never send without the platform's.
    throw new TypeError(
      `${request.method} ${request.url} was not sent: its platform sets \`${request.tls ? "tls" : "proxy"}\`, which traceRequests cannot apply. Turn traceRequests off for it.`,
    );
  }
  let response: Awaited<ReturnType<APIRequestContext["fetch"]>>;
  try {
    response = await context.fetch(request.url, {
      method: request.method,
      headers: { ...request.headers },
      timeout: request.timeoutMs,
      failOnStatusCode: false,
      // The client follows redirects itself, within the request's own origin.
      maxRedirects: 0,
      ...(body instanceof FormData
        ? { multipart: body }
        : body instanceof Uint8Array
          ? { data: Buffer.from(body) }
          : body !== undefined && { data: body }),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const timedOut =
      (error instanceof Error && error.name === "TimeoutError") ||
      /timed out|timeout/i.test(message);
    throw new TransportError(
      `${request.method} ${request.url} failed: ${timedOut ? `timed out after ${request.timeoutMs} ms` : message}`,
      { method: request.method, url: request.url },
      timedOut,
      { cause: error },
    );
  }
  try {
    // The bytes as received, for downloads; the text from them, as `response.text()` reads it.
    const bytes = new Uint8Array(await response.body());
    // Each Set-Cookie apart: `headers()` joins them.
    const cookies = (response.headersArray?.() ?? [])
      .filter((header) => header.name.toLowerCase() === "set-cookie")
      .map((header) => header.value);
    return {
      status: response.status(),
      headers: lowercase(response.headers()),
      body: Buffer.from(bytes).toString("utf8"),
      bytes,
      ...(cookies.length > 0 && { cookies }),
    };
  } finally {
    await response.dispose();
  }
}

function lowercase(headers: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
}
