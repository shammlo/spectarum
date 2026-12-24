import { createApp } from "@spectarum-examples/demo-api";
import { DEMO_USERS } from "@spectarum-examples/demo-api/credentials";
import { describe, expect, it } from "vitest";
import {
  type CaseResult,
  createSession,
  fetchTransport,
  type RateLimitOptions,
  rateLimitCase,
  resolveConfig,
  runPlan,
  suite,
} from "../../src/index.js";
import { createRunContext, requestOf } from "../../src/internal.js";
import { config } from "../resources/fixtures.js";

/** The demo API locks an email after five wrong passwords, for thirty seconds. */
const login: RateLimitOptions = {
  platform: "admin",
  path: "/auth/login",
  limit: 5,
  auth: false,
  body: ({ run }) => ({ email: `${run.unique("nobody")}@example.com`, password: "wrong" }),
};

async function run(
  options: Partial<RateLimitOptions>,
  answer?: (n: number) => Response | undefined,
  retry = false,
) {
  const app = createApp();
  const sent: string[] = [];
  const transport = fetchTransport({
    fetch: async (request) => {
      sent.push(await request.clone().text());
      return answer?.(sent.length) ?? app.fetch(request);
    },
  });
  const { admin, ...others } = config.platforms;
  const resolved = resolveConfig(
    {
      ...config,
      platforms: {
        ...others,
        admin: { ...admin, ...(retry && { retry: { on: [429], times: 3, delayMs: 1 } }) },
      },
    },
    { env: { ADMIN_EMAIL: DEMO_USERS.admin.email, ADMIN_PASSWORD: DEMO_USERS.admin.password } },
  );
  const session = createSession(
    resolved,
    {},
    {
      transport,
      run: createRunContext({ runId: "limit1", workerIndex: 0 }),
    },
  );
  const [result] = await runPlan(suite("s", [rateLimitCase({ ...login, ...options })]), session);
  return { result: result as CaseResult, sent };
}

const message = (result: CaseResult) => (result.error as Error | undefined)?.message ?? "";
const status = (code: number, headers: Record<string, string> = {}) =>
  new Response("{}", { status: code, headers: { "content-type": "application/json", ...headers } });

describe("rateLimitCase", () => {
  it("passes when the API refuses, with the same body each time", async () => {
    const { result, sent } = await run({ retryAfter: true });
    expect(message(result)).toBe("");
    expect(sent).toHaveLength(5);
    expect(new Set(sent).size).toBe(1);
  });

  it("does not let the platform's retry wait the refusal out", async () => {
    const { result, sent } = await run({}, undefined, true);
    expect(message(result)).toBe("");
    expect(sent).toHaveLength(5);
  });

  it("fails when nothing is refused, and says what was answered", async () => {
    const { result, sent } = await run({ limit: 3 });
    expect(sent).toHaveLength(4);
    expect(message(result)).toContain(
      "POST /auth/login answered 4 requests in a row (4 × 401) and refused none; expected 429 after at most 3.",
    );
  });

  it("checks Retry-After when there is one, and that there is one when asked", async () => {
    const limited = (headers?: Record<string, string>) => () => status(429, headers);
    expect(message((await run({}, limited())).result)).toBe("");
    expect(message((await run({ retryAfter: true }, limited())).result)).toContain(
      "without a Retry-After header",
    );
    expect(message((await run({}, limited({ "retry-after": "soon" }))).result)).toContain(
      'answered "soon"',
    );
    const date = { "retry-after": "Wed, 21 Oct 2026 07:28:00 GMT" };
    expect(message((await run({}, limited(date))).result)).toBe("");
  });

  it("fails on an error of the API's own, and takes another refusal when told", async () => {
    expect(message((await run({}, () => status(500))).result)).toContain("answered 500");
    expect(message((await run({ refused: 503 }, () => status(503))).result)).toBe("");
  });

  it("says what is wrong with its options, and which request it is about", () => {
    expect(() => rateLimitCase({ ...login, limit: 0 })).toThrow(/`limit` is how many requests/);
    expect(() => rateLimitCase({ ...login, attempts: 5 } as never)).toThrow(/attempts/);
    const node = rateLimitCase(login);
    expect(node.title).toBe("refuses POST /auth/login after 5 requests");
    expect(node.tags).toEqual(["access"]);
    expect(requestOf(node)).toEqual({ platform: "admin", method: "POST", path: "/auth/login" });
  });
});
