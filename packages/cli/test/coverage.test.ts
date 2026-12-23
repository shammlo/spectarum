import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { project, run } from "./helpers.js";

const store = fileURLToPath(new URL("./fixtures/store.yaml", import.meta.url));

/** A project whose suites test part of the store: the config's prefix is the server's path. */
const files = (suite: string, prefix = "/api/v1") => ({
  "spectarum.config.ts": `
import { defineConfig } from "@spectarum/core";
export default defineConfig({ platforms: { api: { baseUrl: "http://api.test", prefix: "${prefix}" } } });
`,
  "resources/index.ts": `
import { defineAction, defineResource } from "@spectarum/core";
import { zod } from "@spectarum/data/zod";
export const categories = defineResource({
  platform: "api", path: "${prefix ? "" : "/api/v1"}/categories",
  table: true, retrieve: true, create: true, update: true, delete: true,
});
export const products = defineResource({
  platform: "api", path: "/products", retrieve: true, create: true, patch: true,
});
export const publish = defineAction(products, "publish", {
  endpoint: "POST /:id/publish", body: zod.object({ note: zod.string() }),
});
export const archive = defineAction(products, "archive", {
  endpoint: "POST /:id/archive", tests: { "archives": async ({ send }) => { await send({}); } },
});
`,
  "suites/all.suite.ts": `
import { crudSuite, suite } from "@spectarum/core";
import { archive, categories, products, publish } from "../resources/index.ts";
${suite}
`,
});
const SUITE = `
export const c = crudSuite(categories, { update: false });
export const p = suite("Shop", [crudSuite(products, { actions: [publish, archive] })]);
`;

describe("spectarum coverage", () => {
  it("tells what is tested, only refused, untested, and missing from the document", async () => {
    const root = project(files(SUITE));
    const { code, out, err } = await run(root, ["coverage", store]);
    expect({ code, err }).toEqual({ code: 0, err: "" });
    expect(out).toContain(`Only what it must refuse is tested: 1
  ! POST   /products/{id}/publish
`);
    expect(out).toContain("  ✗ PUT    /categories/{id}  a resource has it, no suite tests it\n");
    expect(out).toContain("  ✗ POST   /products/export\n");
    expect(out).toContain(`Tested, but not in the document: 1
  ? POST /products/:id/archive
`);
    expect(out).toContain("Spectarum Store: 7 of 22 requests tested (31%), 1 deprecated left out");
    expect(out).not.toContain("✓");
    expect((await run(root, ["coverage", store, "--all"])).out).toContain(
      "  ✓ GET    /categories\n",
    );
  });

  it("does not count a skipped suite", async () => {
    const root = project(files(`export default crudSuite(categories, { skip: "down" });`));
    expect((await run(root, ["coverage", store])).out).toContain("0 of 22 requests tested (0%)");
  });

  it("finds a resource whose path holds the server's own", async () => {
    const root = project(files(`export default crudSuite(categories);`, ""));
    const { out } = await run(root, ["coverage", store]);
    expect(out).toContain("5 of 22 requests tested");
    expect(out).not.toContain("not in the document");
  });

  it("fails below --min, and leaves out what --ignore names", async () => {
    const root = project(files(SUITE));
    const low = await run(root, ["coverage", store, "--min", "50"]);
    expect(low.code).toBe(1);
    expect(low.err).toBe("31% is below --min 50.");
    const args = [
      "--ignore",
      "/orders*",
      "--ignore",
      "GET /auth/me",
      "--ignore",
      "PUT /products/{x}",
    ];
    const { code, out } = await run(root, ["coverage", store, "--min", "50", ...args]);
    expect(out).toContain("7 of 12 requests tested (58%), 1 deprecated and 10 ignored left out");
    expect(code).toBe(0);
  });

  it("prints JSON", async () => {
    const { out } = await run(project(files(SUITE)), ["coverage", store, "--json"]);
    const report = JSON.parse(out);
    expect(report).toMatchObject({ ok: true, percent: 31, tested: 7, total: 22, deprecated: 1 });
    expect(report.requests).toContainEqual({
      method: "PUT",
      path: "/categories/{id}",
      status: "untested",
      described: true,
    });
    expect(report.unknown).toEqual(["POST /products/:id/archive"]);
  });

  it("fails when a suite cannot be read, and for options written wrong", async () => {
    const broken = await run(project(files(`throw new Error("boom");`)), ["coverage", store]);
    expect(broken.code).toBe(1);
    expect(broken.err).toBe("suites/all.suite.ts could not be read: boom");
    const root = project(files(SUITE));
    for (const [args, message] of [
      [["--min", "lots"], "--min lots: give a number"],
      [["--ignore", "health"], "--ignore health: write it as"],
      [["--platform", "shop"], "--platform shop: the config has api."],
    ] as const) {
      const { code, err } = await run(root, ["coverage", store, ...args]);
      expect(err).toContain(message);
      expect(code).toBe(2);
    }
  });
});
