import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadEnv } from "../src/node/index.js";

describe("loadEnv", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "spectarum-env-"));
    writeFileSync(join(dir, ".env"), "API_URL=http://localhost:4010\nTIMEOUT=1000\nSHARED=base\n");
    writeFileSync(join(dir, ".env.local"), "SHARED=local\n");
    writeFileSync(join(dir, ".env.staging"), 'API_URL="https://staging.example.com"\n# comment\n');
    writeFileSync(join(dir, ".env.staging.local"), "TIMEOUT=5000\n");
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("loads base files only when no environment is selected", () => {
    const target: Record<string, string | undefined> = {};
    const result = loadEnv({ cwd: dir, target });
    expect(target).toEqual({ API_URL: "http://localhost:4010", TIMEOUT: "1000", SHARED: "local" });
    expect(result.files.map((f) => f.slice(dir.length + 1))).toEqual([".env", ".env.local"]);
  });

  it("layers environment files with increasing precedence", () => {
    const target: Record<string, string | undefined> = {};
    loadEnv({ cwd: dir, target, environment: "staging" });
    expect(target).toEqual({
      API_URL: "https://staging.example.com",
      TIMEOUT: "5000",
      SHARED: "local",
    });
  });

  it("reads the environment name from SPECTARUM_ENV", () => {
    const target: Record<string, string | undefined> = { SPECTARUM_ENV: "staging" };
    loadEnv({ cwd: dir, target });
    expect(target.API_URL).toBe("https://staging.example.com");
  });

  it("never overrides real environment variables unless asked", () => {
    const target: Record<string, string | undefined> = { API_URL: "http://from-shell" };
    const result = loadEnv({ cwd: dir, target });
    expect(target.API_URL).toBe("http://from-shell");
    expect(result.applied).not.toContain("API_URL");

    loadEnv({ cwd: dir, target, override: true });
    expect(target.API_URL).toBe("http://localhost:4010");
  });

  it("tolerates missing files and rejects unsafe environment names", () => {
    const empty = mkdtempSync(join(tmpdir(), "spectarum-empty-"));
    expect(loadEnv({ cwd: empty, target: {} })).toEqual({ files: [], applied: [] });
    rmSync(empty, { recursive: true, force: true });
    expect(() => loadEnv({ cwd: dir, target: {}, environment: "../secrets" })).toThrow(
      /Invalid environment name/,
    );
  });
});
