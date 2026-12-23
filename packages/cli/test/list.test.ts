import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { examples, project, run } from "./helpers.js";

const quickstart = join(examples, "quickstart");

const RESOURCES = `
import { defineResource } from "@spectarum/core";
export const notes = defineResource({ platform: "api", path: "/notes", retrieve: true, delete: true });
`;
const SUITE = `
import { crudSuite } from "@spectarum/core";
import { notes } from "../resources.ts";
export default crudSuite(notes);
`;

describe("spectarum list", () => {
  it("lists every test, with its suites and tags, and needs no variables", async () => {
    const { code, out, err } = await run(quickstart, ["list"]);
    expect(err).toBe("");
    expect(code).toBe(0);
    expect(out.split("\n").slice(0, 5)).toEqual([
      "suites/categories.suite.ts 11 tests",
      "  categories",
      "    create",
      "      creates a record  @happy",
      "      rejects missing name  @validation",
    ]);
    expect(out).toContain("11 tests in 1 file\n7 validation, 4 happy");
  });

  it("filters by tag, with or without its @, and by title", async () => {
    const happy = await run(quickstart, ["list", "--tag", "@happy"]);
    expect(happy.out).toContain("4 tests in 1 file");
    const both = await run(quickstart, ["list", "--tag", "happy", "--tag", "validation"]);
    expect(both.out).toContain("11 tests in 1 file");
    const grep = await run(quickstart, ["list", "--grep", "CATEGORIES.*404"]);
    expect(grep.out).toContain("3 tests in 1 file");
  });

  it("exits with 1 when nothing matches", async () => {
    const { code, err } = await run(quickstart, ["list", "--tag", "nope"]);
    expect(code).toBe(1);
    expect(err).toBe("No tests match.");
  });

  it("counts by tag with --summary", async () => {
    const { out } = await run(quickstart, ["list", "--summary"]);
    expect(out).toBe(
      "suites/categories.suite.ts 11 tests\n  7 validation, 4 happy\n\n11 tests in 1 file",
    );
  });

  it("prints JSON for other tools to read", async () => {
    const { out } = await run(quickstart, ["list", "--json"]);
    const { tests, failed } = JSON.parse(out);
    expect(failed).toEqual([]);
    expect(tests).toHaveLength(11);
    expect(tests[0]).toEqual({
      id: "categories/create/creates-a-record",
      file: "suites/categories.suite.ts",
      titlePath: ["categories", "create", "creates a record"],
      tags: ["happy"],
      status: "run",
    });
  });

  it("lists a suite once when an index exports it again", async () => {
    const { code, out } = await run(quickstart, [
      "list",
      "suites/index.ts",
      "suites/categories.suite.ts",
    ]);
    expect(code).toBe(0);
    expect(out).toContain("suites/index.ts 11 tests");
    expect(out).toContain("11 tests in 1 file");
  });

  it("shows which tests are skipped, and why", async () => {
    const root = project({
      "resources.ts": RESOURCES,
      "suites/notes.suite.ts": `
import { crudSuite } from "@spectarum/core";
import { notes } from "../resources.ts";
export const read = crudSuite(notes, { title: "Read", delete: false, skip: "bug 12" });
export const remove = crudSuite(notes, { title: "Delete", retrieve: false, skip: true });
`,
    });
    const { out, err, code } = await run(root, ["list"]);
    expect({ code, err }).toEqual({ code: 0, err: "" });
    expect(out).toMatch(/returns the record {2}@happy {2}skipped: bug 12\n/);
    expect(out).toMatch(/removes the record {2}@happy {2}skipped\n/);
    expect(out).toContain("4 tests in 1 file, 4 skipped");
  });

  it("reports a file it cannot read, lists the others, and exits with 1", async () => {
    const root = project({
      "resources.ts": RESOURCES,
      "suites/notes.suite.ts": SUITE,
      "suites/broken.suite.ts": `throw new Error("boom");`,
    });
    const { code, out, err } = await run(root, ["list"]);
    expect(code).toBe(1);
    expect(err).toBe("suites/broken.suite.ts could not be read: boom");
    expect(out).toContain("suites/notes.suite.ts");
  });

  it("does not look in node_modules, build output or hidden folders", async () => {
    const root = project({
      "resources.ts": RESOURCES,
      "suites/notes.suite.ts": SUITE,
      "dist/notes.suite.js": `throw new Error("built");`,
      ".cache/notes.suite.ts": `throw new Error("hidden");`,
    });
    const { code, err } = await run(root, ["list"]);
    expect({ code, err }).toEqual({ code: 0, err: "" });
  });

  it("says where it looked when there are no suites", async () => {
    const { code, err } = await run(project({}), ["list"]);
    expect(code).toBe(1);
    expect(err).toContain("No suites found: no file ending in .suite.ts");
  });

  it("says when a file exports no suite", async () => {
    const { code, err } = await run(quickstart, ["list", "resources/index.ts"]);
    expect(code).toBe(1);
    expect(err).toBe("No suites are exported from resources/index.ts.");
  });

  it("asks for core when the folder has none", async () => {
    const { code, err } = await run(project({}, { install: false }), ["list"]);
    expect(code).toBe(1);
    expect(err).toContain("@spectarum/core is not installed in");
  });

  describe("with checks the config turns on", () => {
    const files = (permission: string) => ({
      "spectarum.config.ts": `
import { auth, defineConfig, env } from "@spectarum/core";
export default defineConfig({
  platforms: {
    api: {
      baseUrl: env.url("NOT_SET_HERE"),
      auth: auth.login({ path: "/login", credentials: { email: "a@b.test", password: env.secret("NOR_THIS") } }),
    },
  },
  access: { platform: "api", provision: async () => ({ email: "u@b.test", password: "x" }) },
  suites: { api: { unauthenticated: true, permissions: true } },
});
`,
      "resources.ts": `
import { defineResource } from "@spectarum/core";
export const notes = defineResource({ platform: "api", path: "/notes", retrieve: ${permission} });
`,
      "suites/notes.suite.ts": SUITE,
    });

    it("lists them, and needs none of the config's variables", async () => {
      const { code, out, err } = await run(project(files(`{ permission: "notes.view" }`)), [
        "list",
      ]);
      expect(err).toBe("");
      expect(code).toBe(0);
      expect(out).toContain("rejects retrieve without credentials");
      expect(out).toContain("permissions");
    });

    it("fails where a resource states no permission, and says how to go on", async () => {
      const { code, err } = await run(project(files("true")), ["list"]);
      expect(code).toBe(1);
      expect(err).toContain("suites/notes.suite.ts could not be read: The config's `suites`");
      expect(err).toContain("crudSuite(notes): permission tests need a `permission`");
      expect(err).toContain("{ permissions: false }");
    });
  });
});
