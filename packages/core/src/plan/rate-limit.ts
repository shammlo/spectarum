import type { HttpResponse } from "../http/response.js";
import type { HttpMethod } from "../http/transport.js";
import type { Query } from "../http/url.js";
import { NODE_KEYS, rejectUnknown } from "./keys.js";
import { about, type CaseContext, type NodeOptions, type TestCase, testCase } from "./plan.js";
import { nodeOptions, statusList, tagged } from "./shared.js";

/** A request the API answers only so often, and what it answers then. */
export interface RateLimitOptions extends NodeOptions {
  /** The case's title. Defaults to `refuses POST /auth/login after 5 requests`. */
  readonly title?: string;
  /** The platform the request goes to. */
  readonly platform: string;
  /** Defaults to `POST`. */
  readonly method?: HttpMethod;
  /** The request's path, under the platform's prefix: `"/auth/login"`. */
  readonly path: string;
  /** The most requests in a row the API answers. The one after must be refused, if none was before. */
  readonly limit: number;
  /**
   * The body, made once: every request sends the same. Use an account no other test needs, since
   * a sign-in's limit may lock it: `({ run }) => ({ email: `${run.unique("nobody")}@example.com`, … })`.
   */
  readonly body?:
    | Readonly<Record<string, unknown>>
    | ((
        context: CaseContext,
      ) => Promise<Readonly<Record<string, unknown>>> | Readonly<Record<string, unknown>>);
  /** Query parameters of every request. */
  readonly query?: Query;
  /** `false` sends them without the platform's credentials, as a sign-in is. */
  readonly auth?: boolean;
  /** What a refusal answers. Defaults to 429. */
  readonly refused?: number | readonly number[];
  /**
   * Whether the refusal must say when to try again, in a `Retry-After` header. Defaults to
   * `false`: the header is then only checked when there is one.
   */
  readonly retryAfter?: boolean;
}

const KEYS = {
  ...NODE_KEYS,
  title: 1,
  platform: 1,
  method: 1,
  path: 1,
  limit: 1,
  body: 1,
  query: 1,
  auth: 1,
  refused: 1,
  retryAfter: 1,
} satisfies Record<keyof RateLimitOptions, 1>;

/**
 * A test that the API refuses a request sent too often, such as wrong passwords for one account:
 * it sends the request until it is refused, `limit` times and once more at most.
 *
 * @example
 * rateLimitCase({
 *   platform: "admin",
 *   path: "/auth/login",
 *   limit: 5,
 *   auth: false,
 *   body: ({ run }) => ({ email: `${run.unique("nobody")}@example.com`, password: "wrong" }),
 * });
 */
export function rateLimitCase(options: RateLimitOptions): TestCase {
  const { platform, path, limit, body, query, auth, retryAfter } = options;
  const method = options.method ?? "POST";
  const what = `${method} ${path}`;
  const where = `rateLimitCase(${what})`;
  rejectUnknown(where, options, KEYS);
  if (typeof platform !== "string" || typeof path !== "string" || !path.startsWith("/")) {
    throw new TypeError(`${where}: needs a \`platform\` and a \`path\` that starts with "/".`);
  }
  if (!Number.isInteger(limit) || limit < 1) {
    throw new TypeError(
      `${where}: \`limit\` is how many requests the API answers before it refuses, a whole number above 0; got ${JSON.stringify(limit)}.`,
    );
  }
  const refused = [options.refused ?? 429].flat();
  const node = testCase(
    options.title ?? `refuses ${what} after ${limit} request${limit === 1 ? "" : "s"}`,
    async (context) => {
      const sent = typeof body === "function" ? await body(context) : body;
      const http = context.http(platform);
      const answers: number[] = [];
      let refusal: HttpResponse<unknown> | undefined;
      await context.step(`send it until it is refused, ${limit + 1} times at most`, async () => {
        while (!refusal && answers.length <= limit) {
          const response = await http.request(method, path, {
            // The platform's `retry` would wait out the refusal this looks for.
            retry: false,
            ...(sent !== undefined && { body: sent }),
            ...(query !== undefined && { query }),
            ...(auth !== undefined && { auth }),
          });
          answers.push(response.status);
          context.assert.ok(
            response.status < 500 || refused.includes(response.status),
            `Request ${answers.length} of ${what} answered ${response.status}, an error of the API's own.`,
          );
          if (refused.includes(response.status)) refusal = response;
        }
      });
      context.assert.ok(
        refusal !== undefined,
        `${what} answered ${answers.length} requests in a row (${tally(answers)}) and refused none; expected ${statusList(refused)} after at most ${limit}.`,
      );
      const header = refusal?.headers["retry-after"];
      if (header === undefined && !retryAfter) return;
      context.assert.ok(
        header !== undefined && isWait(header),
        header === undefined
          ? `${what} was refused with ${refusal?.status}, without a Retry-After header to say when to try again.`
          : `Retry-After must be whole seconds or an HTTP date; ${what} answered "${header}".`,
      );
    },
    nodeOptions(options),
  );
  return about(tagged(node, "access"), { platform, method, path });
}

/** `5 × 401`, in the order first seen. */
function tally(answers: readonly number[]): string {
  return [...new Set(answers)]
    .map((status) => `${answers.filter((each) => each === status).length} × ${status}`)
    .join(", ");
}

/** Whole seconds, or an HTTP date. */
const isWait = (header: string) =>
  /^\d+$/.test(header.trim()) || (/GMT\s*$/i.test(header) && !Number.isNaN(Date.parse(header)));
