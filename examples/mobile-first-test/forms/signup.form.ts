import { checkbox, email, formSpec, password } from "@spectarum/ui";

export const signupForm = formSpec({
  name: "signup form",
  fields: {
    email: email().required(),
    password: password().required().minLength(8),
    terms: checkbox().required(),
  },
  submit: { name: "Create account" },
  success: { text: "Account created" },
});
