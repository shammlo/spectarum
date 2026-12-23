import { openForm, tap, textOf } from "@spectarum/appium";
import { expect, test } from "@spectarum/vitest";
import { signupForm } from "../forms/signup.form.ts";
import { app } from "./app.ts";

test("asks for the email first", async () => {
  const driver = await app.open();
  await tap(driver, "submit");
  expect(await textOf(driver, "email-error")).toBe("Enter your email");
});

test("signs up on the Team plan", async () => {
  const driver = await app.open();
  const form = await openForm(driver, signupForm);
  await form.fill({ plan: "Team", company: "Acme" });
  await form.submit();
  await form.expectAccepted();
});
