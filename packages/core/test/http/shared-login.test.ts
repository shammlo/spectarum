import { chmod, mkdir, mkdtemp, readdir, readFile, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type AuthContext, auth, Redactor, type TokenStore } from "../../src/index.js";
import { fileTokenStore } from "../../src/node/index.js";

let dir: string;
let logins: number;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "spectarum-test-"));
  logins = 0;
});
afterEach(() => rm(dir, { recursive: true, force: true }));

/** What one worker's client gives its strategy: a login endpoint that hands out new tokens. */
function context(tokens?: TokenStore): AuthContext {
  return {
    redactor: new Redactor(),
    origin: "http://api.test/api/v1",
    ...(tokens && { tokens }),
    send: async () => {
      logins += 1;
      await new Promise((resolve) => setTimeout(resolve, 20));
      return { status: 200, body: { access_token: `token-${logins}` } };
    },
  };
}

/** One worker: its own strategy, as each worker resolves the config itself. */
const worker = (share?: "worker" | "run") =>
  auth.login({
    path: "/auth/login",
    credentials: { email: "admin@example.test", password: "s3cret-pass" },
    ...(share && { share }),
  });

describe('auth.login({ share: "run" })', () => {
  it("logs in once for every worker of the run", async () => {
    const store = fileTokenStore({ dir });
    const workers = [worker("run"), worker("run"), worker("run"), worker("run")];
    const headers = await Promise.all(workers.map((w) => w.headers(context(store))));
    expect(logins).toBe(1);
    expect(new Set(headers.map((h) => h.authorization))).toEqual(new Set(["Bearer token-1"]));
  });

  it("logs in again once for everyone after a 401", async () => {
    const store = fileTokenStore({ dir });
    const [a, b] = [worker("run"), worker("run")];
    await a.headers(context(store));
    await b.headers(context(store));
    const stale = { authorization: "Bearer token-1" };
    await Promise.all([a.refresh?.(context(store), stale), b.refresh?.(context(store), stale)]);
    expect(logins).toBe(2);
    expect((await a.headers(context(store))).authorization).toBe("Bearer token-2");
    expect((await b.headers(context(store))).authorization).toBe("Bearer token-2");
  });

  it("keeps the credentials out of its files, which only the user can read", async () => {
    await worker("run").headers(context(fileTokenStore({ dir })));
    const files = await readdir(dir);
    expect(files).toHaveLength(1);
    expect(files[0]).toMatch(/^[0-9a-f]{32}\.token$/);
    expect(await readFile(join(dir, files[0] as string), "utf8")).toBe("token-1");
  });

  it("keeps no token in a folder others could change", async () => {
    const shared = join(dir, "shared");
    await mkdir(shared, { mode: 0o700 });
    await chmod(shared, 0o777);
    const open = fileTokenStore({ dir: shared });
    await expect(worker("run").headers(context(open))).rejects.toThrow(
      /can be written by other users \(mode 777\).*Remove it/,
    );
    // A link to a folder: whoever made the link chose where the tokens go.
    const linked = join(dir, "linked");
    await symlink(dir, linked);
    await expect(worker("run").headers(context(fileTokenStore({ dir: linked })))).rejects.toThrow(
      /is not a folder \(it is a link or a file\)/,
    );
    expect(logins).toBe(0);
  });

  it("logs in per worker by default, and when no store is given", async () => {
    const store = fileTokenStore({ dir });
    await Promise.all([worker().headers(context(store)), worker().headers(context(store))]);
    expect(logins).toBe(2);
    await Promise.all([worker("run").headers(context()), worker("run").headers(context())]);
    expect(logins).toBe(4);
  });

  it("rejects an unknown share", async () => {
    await expect((async () => worker("everyone" as never).headers(context()))()).rejects.toThrow(
      'auth.login: share must be "worker" or "run", got "everyone".',
    );
  });
});
