// tests/signup-suite.spec.ts
import { register } from "@spectarum/playwright";
import { formSuite } from "@spectarum/playwright/forms";
import { signupForm } from "../forms/signup.form.ts";

// One test per rule the spec states, plus a case of our own.
register([
  formSuite(signupForm, {
    cases: [
      {
        title: "needs a company on the Team plan",
        set: { plan: "Team", company: null },
        error: "company",
      },
    ],
  }),
]);
