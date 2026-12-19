import { request as httpRequest, type IncomingMessage, type OutgoingHttpHeaders } from "node:http";
import { request as httpsRequest, type RequestOptions } from "node:https";
import { connect as tlsConnect } from "node:tls";
import { fetchTransport } from "../http/fetch-transport.js";
import {
  type Transport,
  TransportError,
  type TransportRequest,
  type TransportResponse,
  type TransportTls,
} from "../http/transport.js";

/** What `nodeTransport` takes: the transport for requests that need no `tls` or `proxy`. */
export interface NodeTransportOptions {
  /** Sends the requests that need no `tls` or `proxy`. Defaults to `fetchTransport()`. */
  readonly fallback?: Transport;
}

/**
 * A transport that applies a platform's `tls` (a private CA, mutual TLS) and `proxy` with Node's
 * own `http` and `https`, and sends every other request through `fetchTransport()`. The
 * Playwright and Vitest runners use it.
 *
 * @example
 * const session = createSession(config, resources, { transport: nodeTransport() });
 */
export function nodeTransport(options: NodeTransportOptions = {}): Transport {
  const plain = options.fallback ?? fetchTransport();
  return {
    send: (request) =>
      request.tls !== undefined || request.proxy !== undefined
        ? sendWithNode(request)
        : plain.send(request),
  };
}

async function sendWithNode(request: TransportRequest): Promise<TransportResponse> {
  const target = new URL(request.url);
  const secure = target.protocol === "https:";
  const tls = tlsSettings(request.tls, target.hostname);
  const { body, headers } = await serialize(request);
  const proxy = request.proxy === undefined ? undefined : new URL(request.proxy);
  let timedOut = false;

  return new Promise<TransportResponse>((resolve, reject) => {
    const fail = (error: unknown) => {
      clearTimeout(timer);
      const reason = timedOut
        ? `timed out after ${request.timeoutMs} ms`
        : error instanceof Error
          ? error.message
          : String(error);
      reject(
        new TransportError(
          `${request.method} ${request.url} failed: ${reason}`,
          { method: request.method, url: request.url },
          timedOut,
          { cause: error },
        ),
      );
    };
    const onResponse = (response: IncomingMessage) => {
      const chunks: Buffer[] = [];
      response.on("data", (chunk: Buffer) => chunks.push(chunk));
      response.on("error", fail);
      response.on("end", () => {
        clearTimeout(timer);
        const bytes = new Uint8Array(Buffer.concat(chunks));
        const cookies = response.headers["set-cookie"] ?? [];
        resolve({
          status: response.statusCode ?? 0,
          headers: flatHeaders(response.headers),
          body: new TextDecoder().decode(bytes),
          bytes,
          ...(cookies.length > 0 && { cookies }),
        });
      });
    };
    const send = (options: RequestOptions, secureTarget: boolean) => {
      const outgoing = (secureTarget ? httpsRequest : httpRequest)(options, onResponse);
      outgoing.on("error", fail);
      current = outgoing;
      if (body !== undefined) outgoing.write(body);
      outgoing.end();
    };
    let current: { destroy(error?: Error): void } | undefined;
    const timer = setTimeout(() => {
      timedOut = true;
      current?.destroy(new Error("timeout"));
    }, request.timeoutMs);

    const path = `${target.pathname}${target.search}`;
    const base = { method: request.method, headers: headers as OutgoingHttpHeaders };
    if (!proxy) {
      send({ ...base, ...tls, host: target.hostname, port: portOf(target), path }, secure);
      return;
    }
    const proxyAuth = proxyAuthorization(proxy);
    if (!secure) {
      // A plain-HTTP target: the proxy takes the whole URL.
      send(
        {
          ...base,
          host: proxy.hostname,
          port: portOf(proxy),
          path: target.href,
          headers: { ...base.headers, ...(proxyAuth && { "proxy-authorization": proxyAuth }) },
        },
        proxy.protocol === "https:",
      );
      return;
    }
    // An HTTPS target: a CONNECT tunnel, then TLS to the target through it, so the proxy sees
    // neither the request nor its credentials.
    const authority = `${target.hostname}:${portOf(target)}`;
    const connect = (proxy.protocol === "https:" ? httpsRequest : httpRequest)({
      host: proxy.hostname,
      port: portOf(proxy),
      method: "CONNECT",
      path: authority,
      headers: { host: authority, ...(proxyAuth && { "proxy-authorization": proxyAuth }) },
    });
    current = connect;
    connect.on("error", fail);
    connect.on("connect", (answer: IncomingMessage, socket) => {
      if (answer.statusCode !== 200) {
        socket.destroy();
        fail(new Error(`the proxy refused the tunnel with ${answer.statusCode}`));
        return;
      }
      send(
        {
          ...base,
          ...tls,
          host: target.hostname,
          port: portOf(target),
          path,
          agent: false,
          createConnection: () => tlsConnect({ ...tls, socket }),
        },
        true,
      );
    });
    connect.end();
  });
}

/** Node's TLS options from the platform's, with the server name to check. */
function tlsSettings(tls: TransportTls | undefined, servername: string) {
  return {
    servername,
    rejectUnauthorized: tls?.rejectUnauthorized ?? true,
    ...(tls?.ca !== undefined && { ca: tls.ca as string | string[] }),
    ...(tls?.cert !== undefined && { cert: tls.cert }),
    ...(tls?.key !== undefined && { key: tls.key }),
    ...(tls?.passphrase !== undefined && { passphrase: tls.passphrase }),
  };
}

/** The body as bytes, a form encoded as `fetch` would, with its content type. */
async function serialize(
  request: TransportRequest,
): Promise<{ body?: Uint8Array; headers: Record<string, string> }> {
  const headers = { ...request.headers };
  if (request.body === undefined) return { headers };
  if (typeof request.body === "string") return { body: Buffer.from(request.body), headers };
  if (request.body instanceof FormData) {
    const encoded = new Request("http://localhost/", { method: "POST", body: request.body });
    headers["content-type"] = encoded.headers.get("content-type") ?? "multipart/form-data";
    return { body: new Uint8Array(await encoded.arrayBuffer()), headers };
  }
  return { body: request.body, headers };
}

function portOf(url: URL): number {
  return url.port ? Number(url.port) : url.protocol === "https:" ? 443 : 80;
}

/** `Proxy-Authorization` for a proxy URL with credentials in it. */
function proxyAuthorization(proxy: URL): string | undefined {
  if (!proxy.username && !proxy.password) return undefined;
  const pair = `${decodeURIComponent(proxy.username)}:${decodeURIComponent(proxy.password)}`;
  return `Basic ${Buffer.from(pair).toString("base64")}`;
}

function flatHeaders(headers: IncomingMessage["headers"]): Record<string, string> {
  const flat: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers)) {
    if (value !== undefined) flat[name] = Array.isArray(value) ? value.join(", ") : value;
  }
  return flat;
}
