import { describe, expect, it } from "vitest";
import { closeAtEnd, closeOpened } from "../src/run/closing.js";

describe("closing what a test file opened", () => {
  it("closes each once, and not what was closed before", async () => {
    const closed: string[] = [];
    closeAtEnd(async () => void closed.push("app"));
    const forget = closeAtEnd(async () => void closed.push("closed by hand"));
    forget();
    await closeOpened();
    await closeOpened();
    expect(closed).toEqual(["app"]);
  });
});
