import { formSuite } from "@spectarum/appium";
import { register } from "@spectarum/vitest";
import { signupForm } from "@spectarum-examples/demo-mobile-rn/forms/signup.form.ts";
import { app } from "./app.ts";

// The React Native demo's spec, unchanged: the Flutter app has the same ids.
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
