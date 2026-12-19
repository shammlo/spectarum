import { describe, expect, it } from "vitest";
import { cellNumber, commonStart, sorted } from "../src/forms/table-page.js";

describe("sorted", () => {
  it("reads numbers shown with thousands separators as numbers", () => {
    const shown = ["20", "100", "789", "2,000", "12,000", "20,000"];
    expect(sorted(shown, "ascending")).toBe(true);
    expect(sorted([...shown].reverse(), "descending")).toBe(true);
    expect(sorted(["250", "2,000", "1,500"], "ascending")).toBe(false);
    expect(sorted(["1 500", "12 000", "1 234 567"], "ascending")).toBe(true);
    expect(sorted(["9.5", "1,000.25", "12,500.75"], "ascending")).toBe(true);
  });

  it("keeps a comma that is not a thousands separator as text", () => {
    expect(cellNumber("2,000")).toBe(2000);
    expect(cellNumber("1,234,567")).toBe(1234567);
    expect(cellNumber("2,5")).toBeNaN();
    expect(cellNumber("2,00")).toBeNaN();
    expect(cellNumber("")).toBeNaN();
    expect(sorted(["Acme, Inc", "Beta"], "ascending")).toBe(true);
  });

  it("reads prices and percentages as numbers", () => {
    expect(cellNumber("$39.90")).toBe(39.9);
    expect(cellNumber("$1,250.00")).toBe(1250);
    expect(cellNumber("-$5.00")).toBe(-5);
    expect(cellNumber("\u2212\u20ac3")).toBe(-3);
    expect(cellNumber("12 \u20ac")).toBe(12);
    expect(cellNumber("15%")).toBe(15);
    expect(cellNumber("$")).toBeNaN();
    expect(cellNumber("US$ 4")).toBeNaN();
    expect(sorted(["$39.90", "$120.00", "$1,499.00"], "ascending")).toBe(true);
  });
});

describe("commonStart", () => {
  it("finds the text values start with", () => {
    expect(commonStart(["SP-1-W2-4", "SP-1-W2-5"])).toBe("SP-1-W2-");
    expect(commonStart(["abc", "xyz"])).toBe("");
    expect(commonStart(["same", "same"])).toBe("same");
  });
});
