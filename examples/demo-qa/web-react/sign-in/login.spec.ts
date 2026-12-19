import { register } from "@spectarum/playwright";
import { signInSuite } from "@spectarum/playwright/forms";
import { email, formSpec, password } from "@spectarum/ui";
import { DEMO_USERS } from "@spectarum-examples/demo-api/credentials";

// The React app's login page, as a user signs in. The viewer signs in here, not the admin:
// five wrong passwords lock an account for a while, and the other specs sign in as the admin.
// playwright.react.config.ts runs this file in a project of its own, with no trace or video.
const loginForm = formSpec({
  name: "login form",
  url: "/app/login",
  fields: { email: email(), password: password() },
  submit: { name: "Sign in" },
  success: { url: /\/app\/dashboard$/ },
});

register([
  signInSuite(loginForm, {
    credentials: { email: DEMO_USERS.viewer.email, password: DEMO_USERS.viewer.password },
    wrongPassword: { field: "password", error: "Invalid email or password." },
    tags: ["sign-in"],
  }),
]);
