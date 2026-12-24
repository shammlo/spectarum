import { email, formSpec, password, text } from "@spectarum/ui";
import { customers } from "../api/admin/customers/customers.resource.ts";

/** Signing in, on the Account tab. */
export const signInForm = formSpec({
  name: "sign-in form",
  open: { locate: { testId: "tab-account" } },
  fields: { email: email().required(), password: password().required() },
  submit: { name: "Sign in" },
  success: { text: /^Signed in as / },
});

/**
 * Making an account, behind "Create an account". Its resource is the staff's list of customers:
 * who signs up in the app must be there, and is deleted from there.
 */
export const signUpForm = formSpec({
  name: "sign-up form",
  open: { locate: { testId: "open-sign-up" } },
  resource: customers,
  fields: {
    name: text().required().maxLength(100),
    email: email().required(),
    password: password().required().minLength(8),
  },
  submit: { name: "Create account" },
  success: { text: /^Signed in as / },
});
