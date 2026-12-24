import { checkbox, date, email, formSpec, password, radio, select, text } from "@spectarum/ui";

/**
 * The signup form, as the web demos have it, less what the demo apps leave out (the call time,
 * topics, colour and newsletter, and a URL to land on). Every part has an id in the app (`testID`
 * in React Native, `Semantics(identifier:)` in Flutter), so nothing here says where to find it.
 * The start date is a text field in the React Native app and Flutter's date picker in the
 * Flutter app: the same spec drives both.
 */
export const signupForm = formSpec({
  name: "signup form",
  fields: {
    email: email().required(),
    password: password().required().minLength(8),
    plan: radio().options(["Free", "Team"]),
    company: text().required().when({ field: "plan", is: "Team" }),
    seats: select().options(["1", "Up to 5", "Up to 20"]),
    start: date({ label: "Start date" }).min("2024-01-01").max("2030-12-31"),
    terms: checkbox({ label: "I accept the terms" }).required(),
  },
  submit: { name: "Create account" },
  success: { text: "Account created" },
});
