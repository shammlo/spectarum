import { describe, expect, it } from "vitest";
import { date, email, file, number, phone, text } from "../src/index.js";
import { brokenConstraint } from "../src/internal.js";

describe("brokenConstraint", () => {
  it("names the first constraint a value breaks", () => {
    const name = text().required().minLength(2).maxLength(5).def;
    expect(brokenConstraint(name, null)).toBe("required");
    expect(brokenConstraint(name, "a")).toBe("minLength");
    expect(brokenConstraint(name, "abcdef")).toBe("maxLength");
    expect(brokenConstraint(name, "abc")).toBeUndefined();
    expect(brokenConstraint(email().def, "not-an-email")).toBe("format");
    expect(brokenConstraint(phone().pattern(/\+964[0-9]{10}/).def, "0770")).toBe("pattern");
    expect(brokenConstraint(number().min(0).max(10).def, -1)).toBe("min");
    expect(brokenConstraint(number().min(0).max(10).def, 11)).toBe("max");
    expect(brokenConstraint(date().max("2010-12-31").def, "2011-01-01")).toBe("max");
  });

  it("breaks nothing when the value is empty and the field is optional", () => {
    expect(brokenConstraint(text().maxLength(3).def, "")).toBeUndefined();
  });

  it("checks a file's type and size, and how many files there are", () => {
    const upload = file().accept(["image/*", ".pdf"]).maxSize(10).maxFiles(2).def;
    const png = new File(["png"], "logo.png", { type: "image/png" });
    const pdf = new File(["pdf"], "terms.PDF", { type: "" });
    const text = new File(["text"], "notes.txt", { type: "text/plain" });
    const big = new File(["x".repeat(11)], "big.png", { type: "image/png" });
    expect(brokenConstraint(upload, png)).toBeUndefined();
    expect(brokenConstraint(upload, [png, pdf])).toBeUndefined();
    expect(brokenConstraint(upload, text)).toBe("accept");
    expect(brokenConstraint(upload, [png, big])).toBe("maxSize");
    expect(brokenConstraint(upload, [png, png, png])).toBe("maxFiles");
    // A path is only read when the field is filled.
    expect(brokenConstraint(upload, "fixtures/notes.txt")).toBeUndefined();
  });
});
