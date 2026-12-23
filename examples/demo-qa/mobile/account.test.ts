import { formSuite, signInSuite, tap } from "@spectarum/appium";
import { env } from "@spectarum/core";
import { register } from "@spectarum/vitest";
import { signInForm, signUpForm } from "./account.forms.ts";
import { app } from "./app.ts";

register([
  signInSuite(signInForm, {
    app,
    credentials: { email: env("CUSTOMER_EMAIL"), password: env.secret("CUSTOMER_PASSWORD") },
    wrongPassword: { field: "password", error: "Invalid email or password." },
  }),
  formSuite(signUpForm, {
    app,
    beforeOpen: (driver) => tap(driver, "tab-account"),
    cases: [
      {
        title: "refuses an email that has an account",
        set: { email: "lena@example.com" },
        error: "email",
      },
    ],
  }),
]);
