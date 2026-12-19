import { describe, expect, it } from "vitest";
import type { Locate } from "../src/index.js";
import { toLocates } from "../src/internal.js";

describe("toLocates", () => {
  it("reads selectors, locates, functions and lists of them", () => {
    const fn = () => undefined;
    expect(toLocates(".a")).toEqual([{ selector: ".a" }]);
    expect(toLocates([{ placeholder: "Email" }, "#email", fn])).toEqual([
      { placeholder: "Email" },
      { selector: "#email" },
      fn,
    ]);
    expect(toLocates({ text: "Save", within: { role: "dialog" }, nth: 0 })).toEqual([
      { text: "Save", within: { role: "dialog" }, nth: 0 },
    ]);
  });

  it("needs exactly one way to find, and known keys", () => {
    expect(() => toLocates({} as Locate)).toThrow(
      "locate: a locate has exactly one of role, label",
    );
    expect(() => toLocates({ role: "textbox", label: "Name" } as never)).toThrow(
      "got role and label",
    );
    expect(() => toLocates({ role: "textbox", nmae: "Name" } as never)).toThrow("unknown key nmae");
    expect(() => toLocates([".a", { testId: "x", nth: 1.5 }], "error")).toThrow(
      "error[1]: nth is a whole number",
    );
    expect(() => toLocates({ text: "x", within: { foo: 1 } } as never)).toThrow(
      "locate.within: a locate has exactly one",
    );
    expect(() => toLocates(" ")).toThrow("the selector is empty");
  });
});
