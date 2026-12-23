import { describe, expect, it } from "vitest";
import { shown, tap, textOf } from "../src/index.ts";
import { fakeApp, signupScreen } from "./fake-app.ts";

describe("steps by hand", () => {
  it("taps by an identifier or a text, and reads what shows", async () => {
    const screen = signupScreen();
    const { driver, calls } = fakeApp(screen.render);
    await tap(driver, "terms");
    expect(screen.state.terms).toBe(true);
    expect(await textOf(driver, "submit")).toBe("Create account");
    await tap(driver, { text: "Create account" });
    expect(calls.clicks.at(-1)).toBe("submit");
  });

  it("scrolls to what is below the screen", async () => {
    const screen = signupScreen();
    const { driver, calls } = fakeApp(screen.render, { screen: { height: 300, keyboard: 150 } });
    await expect(shown(driver, "submit")).resolves.toBeDefined();
    expect(calls.scrolls).toContain("down");
  });
});
