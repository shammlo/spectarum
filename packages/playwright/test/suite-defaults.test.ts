import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const fixture = fileURLToPath(new URL("./fixtures/suite-defaults/", import.meta.url));

/** The titles Playwright lists for a file of the fixture, without running any. */
function list(file: string) {
  const { stdout, stderr, status } = spawnSync(
    "npx",
    ["playwright", "test", "--list", "-c", "playwright.config.ts", file],
    { cwd: fixture, encoding: "utf8" },
  );
  return { output: `${stdout}\n${stderr}`, status };
}

describe("the config's suites, in register", () => {
  it("adds its checks to api and web suites, unless a suite says otherwise", () => {
    const { output } = list("suites.pw.ts");
    const titles = output.split("\n");
    const has = (suite: string, check: string) =>
      titles.some((title) => title.includes(`› ${suite} ›`) && title.includes(check));

    for (const check of ["without credentials", "› permissions ›"]) {
      expect(has("api, as the config says", check)).toBe(true);
      expect(has("api, none", check)).toBe(false);
    }
    for (const check of ["has no accessibility violations", "40 characters", "with the keyboard"]) {
      expect(has("form, as the config says", check)).toBe(true);
    }
    for (const check of ["has no accessibility violations", "accepts", "with the keyboard"]) {
      expect(has("form, none", check)).toBe(false);
    }
    expect(has("table, as the config says", "has no accessibility violations")).toBe(true);
  }, 60_000);

  it("stops before any test when a suite states no permission", () => {
    const { output, status } = list(".pw.ts");
    expect(status).toBe(1);
    expect(output).toContain("crudSuite(staff): permission tests need a `permission`");
    expect(output).toContain("{ permissions: false }");
    expect(output).not.toContain("as the config says");
  }, 60_000);
});
