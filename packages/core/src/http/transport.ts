/** An HTTP method. */
export type HttpMethod = "GET" | "HEAD" | "POST" | "PUT" | "PATCH" | "DELETE" | "OPTIONS";

/** Request body as handed to a transport: already serialized. */
export type TransportBody = string | Uint8Array<ArrayBuffer> | FormData;

/** A fully built HTTP request. Runner adapters translate it into their own client. */
export interface TransportRequest {
  /** The request's method. */
  readonly method: HttpMethod;
  /** Absolute URL, query string included. */
  readonly url: string;
  /** Lowercase header names. */
  readonly headers: Readonly<Record<string, string>>;
  /** The body, already serialized. */
  readonly body?: TransportBody;
  /** How long to wait for the response, in milliseconds. */
  readonly timeoutMs: number;
  /** The platform's `tls`, its secrets revealed: only a transport that can apply it may send. */
  readonly tls?: TransportTls;
  /** The platform's `proxy`, credentials included: only a transport that can apply it may send. */
  readonly proxy?: string;
}

/** TLS settings a transport applies to one request. */
export interface TransportTls {
  /** Certificate authorities to trust, PEM. */
  readonly ca?: string | readonly string[];
  /** Client certificate for mutual TLS, PEM. */
  readonly cert?: string;
  /** Its private key, PEM. */
  readonly key?: string;
  /** The key's passphrase. */
  readonly passphrase?: string;
  /** `false` accepts any server certificate. Default true. */
  readonly rejectUnauthorized?: boolean;
}

/** What a transport received. */
export interface TransportResponse {
  /** The response's status. */
  readonly status: number;
  /** Lowercase header names. */
  readonly headers: Readonly<Record<string, string>>;
  /** The raw body as text; empty for no content. */
  readonly body: string;
  /**
   * The raw body as received, for files and other binary bodies that text would corrupt. The
   * built-in transports set it; without it, `HttpResponse.bytes` is `body` encoded as UTF-8.
   */
  readonly bytes?: Uint8Array;
  /** Each `Set-Cookie` header as sent, which `headers` may have joined into one. */
  readonly cookies?: readonly string[];
}

/**
 * Sends requests over the wire. `fetchTransport()` works everywhere; runner adapters
 * provide their own (e.g. Playwright's request context) so traces and reports show
 * every call.
 */
export interface Transport {
  /** Sends `request` and returns what came back, whatever its status; throws `TransportError` when nothing came back. */
  send(request: TransportRequest): Promise<TransportResponse>;
}

/** The request could not complete: network failure, DNS, refused connection or timeout. */
export class TransportError extends Error {
  /** Always `"TransportError"`. */
  override readonly name = "TransportError";
  constructor(
    message: string,
    /** The request that failed: its method and URL. */
    readonly request: { readonly method: HttpMethod; readonly url: string },
    /** It ran out of time, rather than failing to connect. */
    readonly timedOut: boolean,
    options?: { cause?: unknown },
  ) {
    super(message, options);
  }
}
