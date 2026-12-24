import { signInSuite } from "@spectarum/appium";
import { env } from "@spectarum/core";
import { register } from "@spectarum/vitest";
import { signInForm } from "@spectarum-examples/demo-mobile-rn/forms/sign-in.form.ts";
import { app } from "./app.ts";

register([
  signInSuite(signInForm, {
    app,
    link: "spectarum-demo://app/sign-in",
    credentials: { email: env("API_EMAIL"), password: env.secret("API_PASSWORD") },
    wrongPassword: { field: "password", error: "Invalid email or password." },
  }),
]);
