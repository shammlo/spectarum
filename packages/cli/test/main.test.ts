import { join } from "node:path";
import { describe, expect, it } from "vitest";
import manifest from "../package.json" with { type: "json" };
import { examples, run } from "./helpers.js";

describe("the command line", () => {
  it("shows the commands without one, and a command's options with --help", async () => {
    for (const args of [[], ["help"], ["--help"], ["-h"]]) {
      const { code, out } = await run(examples, args);
      expect(code).toBe(0);
      expect(out).toContain("Usage: spectarum <command>");
    }
    expect((await run(examples, ["list", "--help"])).out).toContain("--grep <text>");
    expect((await run(examples, ["doctor", "-h"])).out).toContain("--offline");
  });

  it("shows its version", async () => {
    expect((await run(examples, ["--version"])).out).toBe(manifest.version);
  });

  it("exits with 2 for a command, an option or a path that does not exist", async () => {
    const quickstart = join(examples, "quickstart");
    const cases: [string[], string][] = [
      [["lst"], 'Unknown command "lst"'],
      [["list", "--nope"], "Unknown option '--nope'"],
      [["list", "nowhere"], "nowhere: no such file or folder."],
      [["list", "--grep", "("], "--grep (: Invalid regular expression"],
      [["list", "--cwd", "nowhere"], "is not a folder."],
    ];
    for (const [args, message] of cases) {
      const { code, err } = await run(quickstart, args);
      expect(err).toContain(message);
      expect(code).toBe(2);
    }
  });

  it("works on another folder with --cwd", async () => {
    const { code, out } = await run(examples, ["list", "--cwd", "quickstart", "--summary"]);
    expect(code).toBe(0);
    expect(out).toContain("11 tests in 1 file");
  });
});
