import { describe, expect, it } from "vitest";
import { fromCaller } from "../src/caller.js";

interface Site {
  readonly file: string | undefined;
  readonly line: number | null;
  readonly column: number | null;
}

/** Where the function that called this one was called from, as V8 reports it (no source maps). */
function callSite(skip: (...args: never[]) => unknown): Site {
  const previous = Error.prepareStackTrace;
  try {
    Error.prepareStackTrace = (_, frames) => frames;
    const holder: { stack?: NodeJS.CallSite[] } = {};
    Error.captureStackTrace(holder, skip);
    const frame = holder.stack?.[0];
    return {
      file: frame?.getFileName() ?? undefined,
      line: frame?.getLineNumber() ?? null,
      column: frame?.getColumnNumber() ?? null,
    };
  } finally {
    Error.prepareStackTrace = previous;
  }
}

/** Stands in for `register`: what `fromCaller` returns, and where it was called from. */
function register() {
  return { at: fromCaller(register), caller: callSite(register) };
}

/** What `test()` would record: the frame that called it. */
function declared(at: ReturnType<typeof fromCaller>): { site: Site; args: unknown[] } {
  let seen: { site: Site; args: unknown[] } | undefined;
  function declare(...args: unknown[]) {
    seen = { site: callSite(declare), args };
  }
  at(declare, ["title", 1]);
  if (!seen) throw new Error("declare was not called");
  return seen;
}

describe("fromCaller", () => {
  it("makes the call from the line and column that called register", () => {
    const { at, caller } = register();
    const { site, args } = declared(at);
    expect(args).toEqual(["title", 1]);
    expect(caller.line).toBeGreaterThan(1);
    expect(site).toEqual(caller);
  });

  it("follows an indented call and a call from inside a function", () => {
    const nested = () => {
      const inner = () => {
        const placed = register();
        return placed;
      };
      return inner();
    };
    const { at, caller } = nested();
    expect(caller.column).toBeGreaterThan(17);
    expect(declared(at).site).toEqual(caller);
  });

  it("calls directly when the caller cannot be found, and leaves stack formatting as it was", () => {
    const format = (error: Error) => `formatted ${error.message}`;
    const previous = Error.prepareStackTrace;
    Error.prepareStackTrace = format;
    try {
      // A function that is not on the stack: there is no caller to place the calls at.
      const at = fromCaller(() => {});
      expect(Error.prepareStackTrace).toBe(format);
      const { site, args } = declared(at);
      expect(args).toEqual(["title", 1]);
      expect(site.file).toMatch(/caller\.ts$/);
    } finally {
      Error.prepareStackTrace = previous;
    }
  });
});
