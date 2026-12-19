import { runInThisContext } from "node:vm";

export type Declare = (declare: (...args: never[]) => unknown, args: readonly unknown[]) => void;

/**
 * Playwright records a test's location as the line that called `test()`. Called from here, every
 * generated test would point at this file, in failures, `--list` and the HTML report. This returns
 * a function that makes those calls from code placed at the line that called `fn` (the spec's
 * `register(…)`), so they point there. Where that line cannot be read, it calls them directly.
 */
export function fromCaller(fn: (...args: never[]) => unknown): Declare {
  const direct: Declare = (declare, args) => {
    declare(...(args as never[]));
  };
  const previous = Error.prepareStackTrace;
  try {
    // The raw call sites: Playwright maps them through the spec's source map, as it does its own.
    Error.prepareStackTrace = (_, frames) => frames;
    const holder: { stack?: NodeJS.CallSite[] } = {};
    Error.captureStackTrace(holder, fn);
    const frame = holder.stack?.[0];
    const file = frame?.getFileName();
    const line = frame?.getLineNumber() ?? 0;
    const column = frame?.getColumnNumber() ?? 0;
    if (!file || line < 2 || column < 1) return direct;
    // The call `d(...a)` sits on the second line of this code, at the caller's column; the line
    // offset puts that line at the caller's line, in the caller's file.
    const code = `(d, a) =>\n${" ".repeat(column - 1)}d(...a)`;
    return runInThisContext(code, { filename: file, lineOffset: line - 2 }) as Declare;
  } catch {
    return direct;
  } finally {
    Error.prepareStackTrace = previous;
  }
}
