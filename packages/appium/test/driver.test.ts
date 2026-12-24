import { REDACTED } from "@spectarum/core";
import { checkbox, email, file, formSpec, password, radio, select, text } from "@spectarum/ui";
import { describe, expect, it } from "vitest";
import { FormAcceptedError, FormError, openForm, UnsupportedError } from "../src/index.ts";
import { fakeApp, signupScreen } from "./fake-app.ts";

const signupForm = formSpec({
  name: "signup form",
  fields: {
    email: email().required(),
    password: password().required().minLength(8),
    plan: radio().required().options(["Free", "Team"]),
    company: text().required().when({ field: "plan", is: "Team" }),
    terms: checkbox({ label: "I accept the terms" }).required(),
  },
  submit: { name: "Create account" },
  success: { text: "Account created" },
});

const fast = { timeout: 300 };

describe("openForm", () => {
  it("fills every field by its id and is accepted", async () => {
    const screen = signupScreen();
    const { driver, calls } = fakeApp(screen.render);
    const form = await openForm(driver, signupForm, fast);
    await form.fill({ plan: "Team" });
    expect(screen.state.email).toMatch(/@/);
    expect(screen.state.password.length).toBeGreaterThanOrEqual(8);
    expect(screen.state.plan).toBe("Team");
    expect(screen.state.company).not.toBe("");
    expect(screen.state.terms).toBe(true);
    // Typing opens the keyboard; it is hidden before the next field is looked for: the password,
    // the plan and the terms.
    expect(calls.hideKeyboard).toBe(3);
    await form.submit();
    await form.expectAccepted();
    expect(calls.selectors).toContain(
      'android=new UiSelector().resourceIdMatches("(.+:id/)?email")',
    );
    expect(calls.clicks).toContain("submit");
  });

  it("scrolls to fields below the screen, with the keyboard out of the way", async () => {
    const screen = signupScreen();
    // A short screen: an open keyboard leaves room for two rows; the form is twice as tall.
    const { driver, calls } = fakeApp(screen.render, { screen: { height: 300, keyboard: 150 } });
    const form = await openForm(driver, signupForm, { timeout: 2000 });
    await form.fill({ plan: "Team" });
    expect(screen.state).toMatchObject({ plan: "Team", terms: true });
    expect(screen.state.company).not.toBe("");
    expect(calls.scrolls).toContain("down");
    await form.submit();
    await form.expectAccepted();
  });

  it("types in a field the keyboard covers once it is tapped", async () => {
    const screen = signupScreen();
    // The whole form fits, so nothing scrolls; the keyboard covers the company field and below.
    const { driver } = fakeApp(screen.render, {
      screen: { height: 700, keyboard: 350, covers: true },
    });
    const form = await openForm(driver, signupForm, fast);
    await form.fill({ plan: "Team", company: "Acme" });
    expect(screen.state).toMatchObject({ company: "Acme", terms: true });
    await form.submit();
    await form.expectAccepted();
  });

  it("scrolls back up to an error above the screen", async () => {
    const screen = signupScreen();
    const { driver, calls } = fakeApp(screen.render, { screen: { height: 300, keyboard: 150 } });
    const form = await openForm(driver, signupForm, { timeout: 2000 });
    await form.fill({ email: "not-an-email" });
    await form.submit();
    calls.askedGone.length = 0;
    const report = await form.expectRejected("email", undefined, 2000);
    expect(report.text).toBe("Enter a valid email");
    // A device takes 11 seconds to say that a field scrolled away does not show.
    expect(calls.askedGone).toEqual([]);
  });

  it("leaves a field alone while its condition does not hold", async () => {
    const screen = signupScreen();
    const { driver } = fakeApp(screen.render);
    const form = await openForm(driver, signupForm, fast);
    const filled = await form.fill({ plan: "Free" });
    expect(filled.find((f) => f.field === "company")).toMatchObject({ filled: false });
    expect(screen.state.company).toBe("");
  });

  it("reads a field's error by its <field>-error id", async () => {
    const screen = signupScreen();
    const { driver } = fakeApp(screen.render);
    const form = await openForm(driver, signupForm, fast);
    await form.fill({ password: "x".repeat(7) });
    await form.submit();
    const report = await form.expectRejected("password", undefined, 1000);
    expect(report.text).toBe("Use 8 characters or more");
    expect(report.readings[0]?.rule).toBe('id "password-error"');
  });

  it("checks the error's text when one is given", async () => {
    const screen = signupScreen();
    const { driver } = fakeApp(screen.render);
    const form = await openForm(driver, signupForm, fast);
    await form.fill({ email: null });
    await form.submit();
    await form.expectError("email", "enter your email", 500);
    await expect(form.expectError("email", /valid email/, 300)).rejects.toThrow(
      /expected an error \/valid email\/ after filling null/,
    );
  });

  it("falls back to labels, hints and the text near a field without ids", async () => {
    const screen = signupScreen({ ids: false });
    const { driver } = fakeApp(screen.render);
    const form = await openForm(driver, signupForm, fast);
    await form.fill({ plan: "Team", company: null });
    expect(screen.state.email).toMatch(/@/);
    expect(screen.state.plan).toBe("Team");
    expect(screen.state.terms).toBe(true);
    await form.submit();
    const report = await form.expectRejected("company", undefined, 1000);
    expect(report.text).toBe("Enter your company");
    expect(report.readings.at(-1)?.rule).toBe("text near the field");
  });

  it("reads a radio option found by its text as checked when its parent is", async () => {
    const screen = signupScreen({ ids: false, pressables: true });
    const { driver } = fakeApp(screen.render);
    const form = await openForm(driver, signupForm, fast);
    const filled = await form.fill({ plan: "Team" });
    expect(screen.state.plan).toBe("Team");
    // The company field shows on the Team plan: it is filled.
    expect(filled.find((f) => f.field === "company")).toMatchObject({ filled: true });
    expect(screen.state.company).not.toBe("");
  });

  it("does not take the next field's label for an error", async () => {
    const screen = signupScreen({ ids: false });
    const { driver } = fakeApp(screen.render);
    const form = await openForm(driver, signupForm, fast);
    await form.fill();
    // Nothing submitted: no error shows, and "Password" below the email field is a label.
    const report = await form.errorOf("email");
    expect(report.found).toBe(false);
  });

  it("does not take an empty error element for an error", async () => {
    const screen = signupScreen({ emptyErrors: true, silent: true });
    const { driver } = fakeApp(screen.render);
    const form = await openForm(driver, signupForm, fast);
    await form.fill({ email: "not-an-email" });
    await form.submit();
    // The app keeps an empty email-error on the screen and shows no message: no error shows.
    expect((await form.errorOf("email")).found).toBe(false);
    await expect(form.expectRejected("email", undefined, 300)).rejects.toThrow(
      /expected an error .*\n {2}- id "email-error": nothing/,
    );
  });

  it("fails an invalid case the form accepts", async () => {
    const screen = signupScreen({ acceptsAll: true });
    const { driver } = fakeApp(screen.render);
    const form = await openForm(driver, signupForm, fast);
    await form.fill({ email: "not-an-email" });
    await form.submit();
    const failure = form.expectRejected("email", undefined, 1000);
    await expect(failure).rejects.toBeInstanceOf(FormAcceptedError);
    await expect(failure).rejects.toThrow(
      /but the form accepted it: text "Account created" showed/,
    );
  });

  it("says every way it tried when a field is not on the screen", async () => {
    const { driver } = fakeApp(() => []);
    const form = await openForm(driver, signupForm, fast);
    const failure = form.fill();
    await expect(failure).rejects.toBeInstanceOf(FormError);
    await expect(failure).rejects.toThrow(
      /signup form › email: not found within 300 ms\. Ways tried:\n {2}- id "email": nothing\n {2}- label .*\n {2}- the text field after the text/,
    );
  });

  it("reports the signs of success that did not show", async () => {
    const screen = signupScreen();
    const { driver } = fakeApp(screen.render);
    const spec = formSpec({ ...signupFormInput(), success: { text: "Welcome", timeout: 300 } });
    const form = await openForm(driver, spec, fast);
    await form.fill({ password: "short" });
    await form.submit();
    await expect(form.expectAccepted()).rejects.toThrow(
      /not accepted; every sign of success must show:\n {2}✗ text "Welcome": not shown after 300 ms\nFields showing an error:\n {2}- password: "Use 8 characters or more"/,
    );
  });

  it("masks passwords in failures", async () => {
    const screen = signupScreen();
    const { driver } = fakeApp(screen.render);
    const spec = formSpec({ ...signupFormInput(), success: { text: "Welcome", timeout: 200 } });
    screen.reset();
    const other = await openForm(driver, spec, fast);
    await other.fill({ password: "secret-pass", email: null });
    await other.submit();
    const failure = await other.expectAccepted().catch((error: Error) => error.message);
    expect(failure).toContain(`password: ${REDACTED}`);
    expect(failure).not.toContain("secret-pass");
  });
});

describe("unsupported options", () => {
  it("names each option a phone cannot do", async () => {
    const { driver } = fakeApp(() => []);
    const spec = formSpec({
      name: "web signup",
      url: "/app/signup",
      fields: { email: email(), plan: select({ listbox: "#plans" }).options(["Free"]) },
      success: { url: /welcome/, response: { method: "POST", path: "/signup" } },
    });
    const failure = openForm(driver, spec);
    await expect(failure).rejects.toBeInstanceOf(UnsupportedError);
    await expect(failure).rejects.toThrow(
      /web signup: not supported by @spectarum\/appium:\n {2}- success\.url: .*\n {2}- success\.response: .*\n {2}- fields\.plan\.choice: not supported on mobile/,
    );
  });

  it("opens a form behind a button, ignoring the dialog scope formSpec gives it", async () => {
    const screen = signupScreen();
    let opened = false;
    const { driver, calls } = fakeApp(() =>
      opened
        ? screen.render()
        : [
            {
              key: "open",
              className: "android.widget.TextView",
              text: "New account",
              rect: { x: 0, y: 0, width: 200, height: 40 },
              onClick: () => {
                opened = true;
              },
            },
          ],
    );
    const spec = formSpec({ ...signupFormInput(), open: { name: "New account" } });
    expect(spec.scope).toEqual({ role: "dialog" });
    const form = await openForm(driver, spec, fast);
    expect(calls.clicks).toEqual(["open"]);
    await form.fill();
    expect(screen.state.terms).toBe(true);
  });

  it("notes what the form shows once it is drawn, not the screen before it", async () => {
    // Tapping "Sign up" shows a blank screen for a moment, then the form: an email field with a
    // hint below it, and a button that shows nothing at all.
    let taps = 0;
    let draws = 0;
    let typed = "";
    const box = (y: number, height = 60) => ({ x: 20, y, width: 680, height });
    const { driver } = fakeApp(() => {
      if (taps === 0) {
        const open = () => {
          taps++;
        };
        return [
          {
            key: "open",
            className: "android.widget.Button",
            text: "Sign up",
            rect: box(0),
            onClick: open,
          },
        ];
      }
      if (++draws < 4) return [];
      return [
        {
          key: "email",
          className: "android.widget.EditText",
          hint: "Email",
          text: typed || undefined,
          rect: box(0),
          onText: (value) => {
            typed = value;
          },
        },
        {
          key: "hint",
          className: "android.widget.TextView",
          text: "We never share it",
          rect: box(70, 30),
        },
        {
          key: "submit",
          className: "android.widget.Button",
          text: "Create account",
          rect: box(110),
        },
      ];
    });
    const spec = formSpec({
      name: "signup form",
      fields: { email: email().required() },
      open: { name: "Sign up" },
      submit: { name: "Create account" },
      success: { text: "Account created" },
    });
    const form = await openForm(driver, spec, { timeout: 1000 });
    await form.fill({ email: "not-an-email" });
    await form.submit();
    // The hint was there before anything was filled: it is not the email's error.
    expect((await form.errorOf("email")).found).toBe(false);
  });

  it("reads the error below a field found only by its hint, after the hint is gone", async () => {
    const state = { email: "", error: "", counter: false };
    const box = (y: number, height = 60) => ({ x: 20, y, width: 680, height });
    const { driver } = fakeApp(() => [
      {
        key: "email",
        className: "android.widget.EditText",
        hint: "Email",
        text: state.email || undefined,
        rect: box(0),
        onText: (value) => {
          state.email = value;
        },
      },
      // A character counter, as Flutter's maxLength shows: not an error.
      ...(state.email
        ? [
            {
              key: "count",
              className: "android.view.View",
              desc: `${state.email.length}/50`,
              rect: box(65, 20),
            },
          ]
        : []),
      ...(state.error
        ? [
            {
              key: "error",
              className: "android.widget.TextView",
              text: state.error,
              rect: box(90, 30),
            },
          ]
        : []),
      {
        key: "submit",
        className: "android.widget.Button",
        text: "Create account",
        rect: box(130),
        onClick: () => {
          if (state.counter) return; // Shows nothing at all.
          state.error = state.email.includes("@") ? "" : "Enter a valid email";
        },
      },
    ]);
    const spec = formSpec({
      name: "signup form",
      fields: { email: email().required() },
      submit: { name: "Create account" },
      success: { text: "Account created" },
    });
    state.counter = true;
    const silent = await openForm(driver, spec, { timeout: 300 });
    await silent.fill({ email: "not-an-email" });
    await silent.submit();
    expect((await silent.errorOf("email")).found).toBe(false);
    Object.assign(state, { email: "", counter: false });
    const form = await openForm(driver, spec, { timeout: 300 });
    await form.fill({ email: "still-not-an-email" });
    await form.submit();
    const report = await form.expectRejected("email", undefined, 1000);
    expect(report.text).toBe("Enter a valid email");
  });

  it("lets a custom fill fill any kind", async () => {
    const { driver } = fakeApp(() => []);
    const spec = formSpec({ fields: { avatar: file({ fill: () => {} }) } });
    await expect(openForm(driver, spec, fast)).resolves.toBeDefined();
  });
});

function signupFormInput() {
  return {
    name: "signup form",
    fields: {
      email: email().required(),
      password: password().required().minLength(8),
      plan: radio().required().options(["Free", "Team"]),
      company: text().required().when({ field: "plan", is: "Team" }),
      terms: checkbox({ label: "I accept the terms" }).required(),
    },
    submit: { name: "Create account" },
  };
}
