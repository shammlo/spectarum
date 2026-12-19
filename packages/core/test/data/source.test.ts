import { describe, expect, it } from "vitest";
import { z } from "zod";
import { type DataModule, installedData } from "../../src/internal.js";

const schema = z.object({ name: z.string() });
const context = { name: "categories", seed: "1", unique: () => "sp-x", omit: [] };

describe("installedData", () => {
  it("loads the package once, on the first payload, and generates with it", async () => {
    let loads = 0;
    const source = installedData(async () => {
      loads++;
      return { schemaData: () => ({ generate: () => ({ name: "Lamps" }) }) } as DataModule;
    });
    expect(loads).toBe(0);
    expect(await source.generate(schema, context)).toEqual({ name: "Lamps" });
    expect(await source.generate(schema, context)).toEqual({ name: "Lamps" });
    expect(loads).toBe(1);
  });

  it("says to install @spectarum/data, or give a sample, when it is not installed", async () => {
    const source = installedData(() => Promise.reject(new Error("Cannot find package")));
    await expect(source.generate(schema, context)).rejects.toThrow(
      "categories: generating test data from its schema needs @spectarum/data. Install it, or give categories a `sample`.",
    );
  });
});
