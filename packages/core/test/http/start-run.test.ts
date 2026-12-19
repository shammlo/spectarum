import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { afterEach, describe, expect, it } from "vitest";
import { RUN_ID_ENV } from "../../src/index.js";
import { startRun, tokenDir } from "../../src/internal-node.js";
import { clearSharedTokens } from "../../src/node/index.js";

const before = new Set(process.listeners("exit"));
afterEach(() => {
  for (const listener of process.listeners("exit")) {
    if (!before.has(listener)) process.off("exit", listener);
  }
});
const added = () => process.listeners("exit").filter((listener) => !before.has(listener));

describe("startRun", () => {
  it("starts a run and deletes its shared tokens when the process exits", async () => {
    const env: Record<string, string | undefined> = {};
    const runId = startRun(env);
    expect(env[RUN_ID_ENV]).toBe(runId);
    await mkdir(tokenDir(runId), { recursive: true });

    const [onExit] = added();
    (onExit as () => void)();
    expect(existsSync(tokenDir(runId))).toBe(false);
  });

  it("never puts the token folder outside the temp folder", async () => {
    expect(() => tokenDir("/../../home/user/project")).toThrow(/Invalid run id/);
    expect(() => tokenDir("feature/x")).toThrow(/Invalid run id/);
    await expect(clearSharedTokens("/../../home/user/project")).rejects.toThrow(/Invalid run id/);
    expect(() => startRun({ [RUN_ID_ENV]: "../x" })).toThrow(/Invalid SPECTARUM_RUN_ID/);
  });

  it("leaves a run id set from outside to whoever set it", () => {
    expect(startRun({ [RUN_ID_ENV]: "ci-run-7" })).toBe("ci-run-7");
    expect(added()).toEqual([]);
  });
});
