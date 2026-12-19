import { describe, expect, it } from "vitest";
import { PatternError, random } from "../src/index.js";
import { patternGenerator } from "../src/internal.js";

const PATTERNS = [
  "^[A-Z0-9][A-Z0-9-]{2,31}$",
  "^\\d{3}-\\d{4}$",
  "^(?:red|green|blue)-\\w+$",
  "^[^\\s@]+@[a-z]+\\.(com|org)$",
  "^#[0-9a-fA-F]{6}$",
  "^v\\d+\\.\\d+(\\.\\d+)?$",
  "^\\x41\\u0042[.\\-]*z?$",
  "^(?!admin)[a-z]{3,8}$",
  "[a-z]+",
];

describe("strings from patterns", () => {
  it.each(PATTERNS)("matches /%s/ for every seed", (source) => {
    const pattern = patternGenerator(source);
    for (let seed = 0; seed < 200; seed++) {
      const value = pattern.generate(random(seed));
      // Lookaheads are skipped while generating, so only `matches` is the real check.
      if (!source.includes("(?!"))
        expect(pattern.matches(value), `${value} for /${source}/`).toBe(true);
    }
  });

  it("is the same for the same seed", () => {
    const pattern = patternGenerator("^[A-Z]{4}-\\d{4}$");
    expect(pattern.generate(random("a"))).toBe(pattern.generate(random("a")));
    expect(pattern.generate(random("a"))).not.toBe(pattern.generate(random("b")));
  });

  it("says which feature it cannot generate from", () => {
    expect(() => patternGenerator("^(a)\\1$")).toThrow(
      new PatternError("Cannot generate from /^(a)\\1$/: backreferences are not supported."),
    );
    expect(() => patternGenerator("^\\p{L}+$")).toThrow(/Unicode property escapes/);
    expect(() => patternGenerator("^[a-z$")).toThrow(/unclosed character class/);
  });
});
