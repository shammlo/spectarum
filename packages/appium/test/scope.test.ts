import { email, formSpec, password } from "@spectarum/ui";
import { describe, expect, it } from "vitest";
import { openForm, UnsupportedError } from "../src/index.ts";
import { fakeApp, type View } from "./fake-app.ts";

/**
 * Two forms on one screen, each with an `email` field, its error and a "Continue" button: sign
 * in above, sign up below, each in a container with its own id.
 */
function twoForms() {
  const forms = {
    login: { email: "", error: "", done: false },
    signup: { email: "", error: "", done: false },
  };
  const box = (y: number, height = 60) => ({ x: 20, y, width: 680, height });
  const formView = (name: "login" | "signup", top: number): View => {
    const state = forms[name];
    return {
      key: `${name}-form`,
      className: "android.view.ViewGroup",
      resourceId: `${name}-form`,
      rect: box(top, 220),
      children: [
        {
          key: `${name}-email`,
          className: "android.widget.EditText",
          resourceId: "email",
          hint: "Email",
          text: state.email || undefined,
          rect: box(top),
          onText: (text) => {
            state.email = text;
          },
        },
        ...(state.error
          ? [
              {
                key: `${name}-email-error`,
                className: "android.widget.TextView",
                resourceId: "email-error",
                text: state.error,
                rect: box(top + 70, 30),
              },
            ]
          : []),
        {
          key: `${name}-submit`,
          className: "android.widget.Button",
          text: "Continue",
          rect: box(top + 110),
          onClick: () => {
            state.error = state.email.includes("@") ? "" : `${name}: enter your email`;
            state.done = state.error === "";
          },
        },
      ],
    };
  };
  const render = (): View[] => [
    formView("login", 0),
    formView("signup", 300),
    ...(forms.signup.done
      ? [{ key: "welcome", className: "android.widget.TextView", text: "Welcome", rect: box(600) }]
      : []),
  ];
  return { forms, render };
}

const signup = (scope?: string | { testId: string }) =>
  formSpec({
    name: "signup form",
    fields: { email: email().required() },
    submit: { name: "Continue" },
    success: { text: "Welcome" },
    ...(scope !== undefined && { scope }),
  });

const fast = { timeout: 500 };

describe("a spec's scope", () => {
  it("fills, submits and reads errors inside the form it names", async () => {
    const screen = twoForms();
    const { driver } = fakeApp(screen.render);
    const form = await openForm(driver, signup({ testId: "signup-form" }), fast);
    await form.fill({ email: "nope" });
    expect(screen.forms).toMatchObject({ login: { email: "" }, signup: { email: "nope" } });
    await form.submit();
    expect(screen.forms.login.error).toBe("");
    const report = await form.expectRejected("email", undefined, 1000);
    expect(report.text).toBe("signup: enter your email");
    await form.fill({ email: "ada@example.com" });
    await form.submit();
    await form.expectAccepted();
  });

  it("takes a WebdriverIO selector as a string", async () => {
    const screen = twoForms();
    const { driver } = fakeApp(screen.render);
    const spec = signup('android=new UiSelector().resourceIdMatches("signup-form")');
    const form = await openForm(driver, spec, fast);
    await form.fill({ email: "ada@example.com" });
    expect(screen.forms.signup.email).toBe("ada@example.com");
  });

  it("without one, takes the first form's field", async () => {
    const screen = twoForms();
    const { driver } = fakeApp(screen.render);
    const form = await openForm(driver, signup(), fast);
    await form.fill({ email: "ada@example.com" });
    expect(screen.forms.login.email).toBe("ada@example.com");
  });

  it("says where it looked when the form is not there", async () => {
    const screen = twoForms();
    const { driver } = fakeApp(screen.render);
    const form = await openForm(driver, signup({ testId: "checkout-form" }), fast);
    await expect(form.fill({ email: "ada@example.com" })).rejects.toThrow(
      /signup form › email: not found within 500 ms\. Ways tried:\n {2}- id "email" inside id "checkout-form": nothing/,
    );
  });

  it("is no longer refused, but a frame still is", () => {
    const { driver } = fakeApp(() => []);
    const framed = formSpec({ name: "pay", fields: { card: password() }, frame: "iframe" });
    return expect(openForm(driver, framed)).rejects.toBeInstanceOf(UnsupportedError);
  });
});
