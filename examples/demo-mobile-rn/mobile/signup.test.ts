import { formSuite } from "@spectarum/appium";
import { register } from "@spectarum/vitest";
import { signupForm } from "../forms/signup.form.ts";
import { app } from "./app.ts";

// One test per rule the spec states, plus a case of our own, as the web demo's suite has.
register([
  formSuite(signupForm, {
    app,
    cases: [
      {
        title: "needs a company on the Team plan",
        set: { plan: "Team", company: null },
        error: "company",
      },
    ],
  }),
]);
