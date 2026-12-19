import type { APIRequestContext } from "@playwright/test";
import { TransportError, type TransportRequest } from "@spectarum/core";
import { describe, expect, it } from "vitest";
import {
  playwrightTransport,
  type RecordedExchange,
  SwitchingTransport,
} from "../src/transport.js";

interface Sent {
  readonly url: string;
  readonly options: Record<string, unknown>;
}

/** A request context that records what it was asked to send. */
function fakeContext(
  name: string,
  sent: (Sent & { context: string })[],
  answer: Uint8Array = new TextEncoder().encode('{"data":{"id":7}}'),
) {
  return {
    async fetch(url: string, options: Record<string, unknown>) {
      sent.push({ context: name, url, options });
      return {
        status: () => 201,
        headers: () => ({ "Content-Type": "application/json", "X-Content-Id": "7" }),
        body: async () => Buffer.from(answer),
        dispose: async () => {},
      };
    },
  } as unknown as APIRequestContext;
}

/** A request context whose every request fails with `message`. */
const failing = (message: string) =>
  ({
    fetch: async () => {
      throw new Error(message);
    },
  }) as unknown as APIRequestContext;

const request = (overrides: Partial<TransportRequest> = {}): TransportRequest => ({
  method: "POST",
  url: "http://store.test/api/v1/products",
  headers: { "content-type": "application/json" },
  body: '{"name":"lamp"}',
  timeoutMs: 5000,
  ...overrides,
});

describe("playwrightTransport", () => {
  it("sends the request as built and lowercases response headers", async () => {
    const sent: (Sent & { context: string })[] = [];
    const response = await playwrightTransport(fakeContext("a", sent)).send(request());
    expect(sent).toEqual([
      {
        context: "a",
        url: "http://store.test/api/v1/products",
        options: {
          method: "POST",
          headers: { "content-type": "application/json" },
          timeout: 5000,
          failOnStatusCode: false,
          maxRedirects: 0,
          data: '{"name":"lamp"}',
        },
      },
    ]);
    expect(response).toEqual({
      status: 201,
      headers: { "content-type": "application/json", "x-content-id": "7" },
      body: '{"data":{"id":7}}',
      bytes: new TextEncoder().encode('{"data":{"id":7}}'),
    });
  });

  it("keeps a binary body byte for byte", async () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0xff, 0x00, 0xfe]);
    const response = await playwrightTransport(fakeContext("a", [], png)).send(request());
    expect(response.bytes).toEqual(png);
  });

  it("sends bytes as a buffer, form data as multipart and nothing without a body", async () => {
    const sent: (Sent & { context: string })[] = [];
    const transport = playwrightTransport(fakeContext("a", sent));
    const form = new FormData();
    form.set("file", "x");
    await transport.send(request({ body: new Uint8Array([1, 2]) }));
    await transport.send(request({ body: form }));
    const { body: _body, ...get } = request({ method: "GET" });
    await transport.send(get);
    expect(Buffer.isBuffer(sent[0]?.options.data)).toBe(true);
    expect(sent[1]?.options.multipart).toBe(form);
    expect(sent[2]?.options).not.toHaveProperty("data");
  });

  it("reports failures as transport errors, timeouts included", async () => {
    const refused = playwrightTransport(failing("connect ECONNREFUSED")).send(request());
    await expect(refused).rejects.toThrow(TransportError);
    await expect(refused).rejects.toMatchObject({ timedOut: false });
    const slow = playwrightTransport(failing("Request timed out after 5000ms")).send(request());
    await expect(slow).rejects.toMatchObject({
      message: "POST http://store.test/api/v1/products failed: timed out after 5000 ms",
      timedOut: true,
    });
  });
});

describe("SwitchingTransport", () => {
  const via = (name: string, sent: (Sent & { context: string })[]) =>
    playwrightTransport(fakeContext(name, sent));

  it("sends through the current test's transport, and the worker's between tests", async () => {
    const sent: (Sent & { context: string })[] = [];
    const transport = new SwitchingTransport(via("worker", sent));
    await transport.send(request());
    const release = transport.use({ via: via("test", sent) });
    await transport.send(request());
    release();
    await transport.send(request());
    expect(sent.map((entry) => entry.context)).toEqual(["worker", "test", "worker"]);
  });

  it("ignores a stale release once another test took over", async () => {
    const sent: (Sent & { context: string })[] = [];
    const transport = new SwitchingTransport(via("worker", sent));
    const first = transport.use({ via: via("first", sent) });
    transport.use({ via: via("second", sent) });
    first();
    await transport.send(request());
    expect(sent.map((entry) => entry.context)).toEqual(["second"]);
  });

  it("records what the current test sends, failures included, and nothing between tests", async () => {
    const sent: (Sent & { context: string })[] = [];
    const transport = new SwitchingTransport(via("worker", sent));
    const log: RecordedExchange[] = [];
    const release = transport.use({ log });
    await transport.send(request());
    const refused = new SwitchingTransport(playwrightTransport(failing("connect ECONNREFUSED")));
    refused.use({ log });
    await expect(refused.send(request({ method: "GET" }))).rejects.toThrow(TransportError);
    release();
    await transport.send(request());

    expect(sent.map((entry) => entry.context)).toEqual(["worker", "worker"]);
    expect(
      log.map((entry) => [entry.request.method, entry.response?.status, !!entry.error]),
    ).toEqual([
      ["POST", 201, false],
      ["GET", undefined, true],
    ]);
  });
});

describe("playwrightTransport and a platform's tls or proxy", () => {
  it("refuses to send rather than send without them", async () => {
    const sent: (Sent & { context: string })[] = [];
    const transport = playwrightTransport(fakeContext("trace", sent));
    const request: TransportRequest = {
      method: "GET",
      url: "https://api.test/x",
      headers: {},
      timeoutMs: 1000,
      proxy: "http://proxy.test:3128",
    };
    await expect(transport.send(request)).rejects.toThrow(/sets `proxy`.*traceRequests/);
    expect(sent).toEqual([]);
  });
});
