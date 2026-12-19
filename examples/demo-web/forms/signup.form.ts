import {
  checkbox,
  color,
  date,
  email,
  formSpec,
  multiselect,
  password,
  radio,
  select,
  text,
  time,
  toggle,
} from "@spectarum/ui";

/** The signup form: native validation only, a conditional field and a custom switch. */
export const signupForm = formSpec({
  url: "/app/signup",
  fields: {
    email: email().required(),
    password: password().required().minLength(8),
    birthday: date({ label: "Birthday (optional)" }).min("1900-01-01"),
    meeting: time({ label: "Preferred call time (optional)" }).min("09:00").max("17:00"),
    plan: radio().required().options(["Free", "Team"]),
    company: text().required().when({ field: "plan", is: "Team" }),
    seats: select(),
    topics: multiselect(),
    colour: color({ label: "Favourite colour" }),
    newsletter: toggle(),
    terms: checkbox({ label: "I accept the terms" }).required(),
  },
  submit: { name: "Create account" },
  success: { url: /\/app\/welcome$/ },
});
