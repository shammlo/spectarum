import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const SRC = join(import.meta.dirname, "..", "src");
const NODE_ONLY = join(SRC, "node");

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) return path === NODE_ONLY ? [] : sourceFiles(path);
    return path.endsWith(".ts") ? [path] : [];
  });
}

describe("main entry point", () => {
  it("does not import Node built-ins, so it stays browser-safe", () => {
    const offenders = sourceFiles(SRC).filter((file) =>
      /from\s+["']node:|require\(["']node:|reference types="node"/.test(readFileSync(file, "utf8")),
    );
    expect(offenders.map((file) => relative(SRC, file))).toEqual([]);
  });
});
