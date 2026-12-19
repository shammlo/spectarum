import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const fixture = fileURLToPath(new URL("./fixtures/location/", import.meta.url));

interface Listed {
  readonly suites?: readonly Listed[];
  readonly specs?: readonly { title: string; file: string; line: number; column: number }[];
}

function specs(node: Listed): { title: string; file: string; line: number; column: number }[] {
  return [...(node.specs ?? []), ...(node.suites ?? []).flatMap(specs)];
}

describe("register", () => {
  it("places each generated test at the spec's register(…) line", () => {
    const output = execFileSync(
      "npx",
      ["playwright", "test", "--list", "--reporter=json", "-c", "playwright.config.ts"],
      { cwd: fixture, encoding: "utf8" },
    );
    const listed = specs(JSON.parse(output) as Listed);
    expect(listed.map(({ title, file, line, column }) => ({ title, file, line, column }))).toEqual([
      { title: "first", file: "located.pw.ts", line: 5, column: 1 },
      { title: "second", file: "located.pw.ts", line: 5, column: 1 },
      // Indented, inside a describe: the column is register's too.
      { title: "third", file: "nested.pw.ts", line: 6, column: 3 },
    ]);
  }, 60_000);
});
