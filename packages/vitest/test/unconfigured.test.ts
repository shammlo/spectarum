import { suite, testCase } from "@spectarum/core";
import { describe, expect, it } from "vitest";
import { spectarum } from "../src/config.js";
import { register } from "../src/index.js";

// No configure() here: what a project of app forms has, before it uses an API.
register([
  suite("an app's form", [
    testCase("runs without a config", async ({ step, create }) => {
      await step("open the app", () => {});
      expect(() => create({} as never)).toThrow(/Spectarum is not configured/);
    }),
  ]),
]);

describe("spectarum()", () => {
  it("needs no setup file", () => {
    expect(spectarum()).toMatchObject({ setupFiles: [], strictTags: false });
    expect(spectarum("./setup.ts", { tags: ["smoke"] })).toMatchObject({
      setupFiles: ["./setup.ts"],
      tags: expect.arrayContaining([{ name: "smoke" }]),
    });
  });

  it("runs one file at a time, with time for an app, for mobile", () => {
    const mobile = { fileParallelism: false, testTimeout: 120_000, hookTimeout: 120_000 };
    expect(spectarum({ mobile: true })).toMatchObject({ setupFiles: [], ...mobile });
    expect(spectarum("./setup.ts", { mobile: true })).toMatchObject({
      setupFiles: ["./setup.ts"],
      ...mobile,
    });
    expect(spectarum()).not.toHaveProperty("fileParallelism");
  });
});
