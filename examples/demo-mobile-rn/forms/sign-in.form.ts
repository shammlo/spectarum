import { email, formSpec, password } from "@spectarum/ui";

/** The sign-in form. Both apps check what is typed with the demo API, and show who signed in. */
export const signInForm = formSpec({
  name: "sign-in form",
  fields: {
    email: email().required(),
    password: password().required(),
  },
  submit: { name: "Sign in" },
  success: { text: /^Signed in as / },
});
