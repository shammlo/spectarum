import {
  type Transport,
  TransportError,
  type TransportRequest,
  type TransportResponse,
} from "./transport.js";

/** A `fetch` function: the global one, or an app's own handler. */
export type FetchLike = (input: Request) => Promise<Response>;

/** What `fetchTransport` takes. */
export interface FetchTransportOptions {
  /**
   * The fetch implementation. Defaults to the global `fetch`. Pass an in-process
   * handler such as a Hono or Next.js app's `fetch` to test without a server.
   */
  readonly fetch?: FetchLike;
}

/** A transport built on the standard Fetch API (Node ≥ 20, browsers, edge runtimes). */
export function fetchTransport(options: FetchTransportOptions = {}): Transport {
  const send: FetchLike = options.fetch ?? ((request) => globalThis.fetch(request));
  return {
    async send(request: TransportRequest): Promise<TransportResponse> {
      if (request.tls !== undefined || request.proxy !== undefined) {
        // Never send without the TLS or proxy settings the platform asks for.
        throw new TypeError(
          `${request.method} ${request.url} was not sent: its platform sets \`${request.tls ? "tls" : "proxy"}\`, which fetchTransport() cannot apply. Use nodeTransport() from @spectarum/core/node (the Playwright and Vitest runners do).`,
        );
      }
      const signal = AbortSignal.timeout(request.timeoutMs);
      let response: Response;
      let bytes: Uint8Array;
      try {
        // Enforce the timeout here as well: in-process handlers (and some fetch
        // polyfills) ignore the request's signal and would otherwise hang forever.
        [response, bytes] = await withSignal(signal, async () => {
          const res = await send(
            new Request(request.url, {
              method: request.method,
              headers: request.headers,
              ...(request.body !== undefined && { body: request.body }),
              signal,
              // The client follows redirects itself, within the request's own origin.
              redirect: "manual",
            }),
          );
          return [res, new Uint8Array(await res.arrayBuffer())] as const;
        });
      } catch (error) {
        const timedOut = signal.aborted;
        const reason = timedOut
          ? `timed out after ${request.timeoutMs} ms`
          : error instanceof Error
            ? error.message
            : String(error);
        throw new TransportError(
          `${request.method} ${request.url} failed: ${reason}`,
          { method: request.method, url: request.url },
          timedOut,
          { cause: error },
        );
      }
      const headers: Record<string, string> = {};
      response.headers.forEach((value, name) => {
        headers[name] = value;
      });
      const cookies = response.headers.getSetCookie?.() ?? [];
      // Decoded as `Response.text()` decodes: UTF-8, a byte-order mark dropped.
      return {
        status: response.status,
        headers,
        body: new TextDecoder().decode(bytes),
        bytes,
        ...(cookies.length > 0 && { cookies }),
      };
    },
  };
}

function withSignal<T>(signal: AbortSignal, run: () => Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signal.reason);
    signal.addEventListener("abort", onAbort, { once: true });
    run()
      .then(resolve, reject)
      .finally(() => signal.removeEventListener("abort", onAbort));
  });
}
