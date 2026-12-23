import { checkbox, email, formSpec, password } from "@spectarum/ui";
import { describe, expect, it } from "vitest";
import { openForm } from "../src/index.ts";
import { fakeApp, flutterScreen } from "./fake-app.ts";

const signupForm = formSpec({
  name: "signup form",
  fields: {
    email: email().required(),
    password: password().required().minLength(8),
    terms: checkbox({ label: "I accept the terms" }).required(),
  },
  submit: { name: "Create account" },
  success: { text: "Account created" },
});

const fast = { timeout: 300 };

describe("a Flutter-shaped screen", () => {
  it("types into the text field inside the wrapper that has the id", async () => {
    const screen = flutterScreen();
    const { driver, calls } = fakeApp(screen.render);
    const form = await openForm(driver, signupForm, fast);
    await form.fill();
    expect(screen.state.email).toMatch(/@/);
    expect(calls.typed[0]?.key).toBe("email-input");
  });

  it("finds a field by a label shown as content-desc, and ticks the checkbox inside its tile", async () => {
    const screen = flutterScreen();
    const { driver } = fakeApp(screen.render);
    const form = await openForm(driver, signupForm, fast);
    await form.fill();
    expect(screen.state.password.length).toBeGreaterThanOrEqual(8);
    expect(screen.state.terms).toBe(true);
    await form.submit();
    await form.expectAccepted();
  });

  it("reads an error with no id from the text just below its field", async () => {
    const screen = flutterScreen();
    const { driver } = fakeApp(screen.render);
    const form = await openForm(driver, signupForm, fast);
    await form.fill({ password: "short" });
    await form.submit();
    const report = await form.expectRejected("password", undefined, 1000);
    expect(report.text).toBe("Use 8 characters or more");
    expect(report.readings.at(-1)?.rule).toBe("text near the field");
  });

  it("says how to give a field an identifier when nothing finds it", async () => {
    const { driver } = fakeApp(() => []);
    const form = await openForm(driver, signupForm, fast);
    await expect(form.fill()).rejects.toThrow(
      /No element has the id "email", and no label or text matched\. .*Semantics\(identifier: "email"\).*a Key is not one Appium can see.*ExcludeSemantics/,
    );
  });

  it("says how to give an error an identifier when no error shows", async () => {
    const screen = flutterScreen();
    const { driver } = fakeApp(screen.render);
    const form = await openForm(driver, signupForm, fast);
    await form.fill();
    await expect(form.expectError("email", undefined, 300)).rejects.toThrow(
      /No element has the id "email-error"\. Flutter gives an InputDecoration's errorText no identifier/,
    );
  });
});
