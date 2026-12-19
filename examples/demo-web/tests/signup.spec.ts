import type { Locator } from "@playwright/test";
import { expect, test } from "./fixtures.ts";

const validity = (field: Locator) =>
  field.evaluate((element: HTMLInputElement) => ({
    valid: element.validity.valid,
    valueMissing: element.validity.valueMissing,
    tooShort: element.validity.tooShort,
    typeMismatch: element.validity.typeMismatch,
    message: element.validationMessage,
  }));

test("the browser blocks an empty form and holds the messages", async ({ page }) => {
  await page.goto("/app/signup");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/app\/signup$/);

  for (const label of ["Email", "Password", "I accept the terms"]) {
    const state = await validity(page.getByLabel(label));
    expect(state, label).toMatchObject({ valid: false, valueMissing: true });
    expect(state.message, label).not.toBe("");
  }
  expect(await validity(page.getByLabel("Birthday (optional)"))).toMatchObject({ valid: true });
  // Nothing is linked through ARIA here: native validity is the only source.
  await expect(page.getByLabel("Email")).not.toHaveAttribute("aria-invalid");
});

test("format and length constraints", async ({ page }) => {
  await page.goto("/app/signup");
  await page.getByLabel("Email").fill("not-an-email");
  await page.getByLabel("Password").fill("short");
  expect(await validity(page.getByLabel("Email"))).toMatchObject({ typeMismatch: true });
  // minlength only applies to values a user typed, which fill() counts as.
  expect(await validity(page.getByLabel("Password"))).toMatchObject({ tooShort: true });
});

test("company appears, and is required, only on the Team plan", async ({ page }) => {
  await page.goto("/app/signup");
  const company = page.getByLabel("Company");
  await expect(company).toBeHidden();
  await page.getByRole("radio", { name: "Team" }).check();
  await expect(company).toBeVisible();
  expect(await validity(company)).toMatchObject({ valueMissing: true });
  await page.getByRole("radio", { name: "Free" }).check();
  await expect(company).toBeHidden();
});

test("a valid signup lands on the welcome page", async ({ page }) => {
  await page.goto("/app/signup");
  await page.getByLabel("Email").fill("new.user@example.test");
  await page.getByLabel("Password").fill("correct horse battery");
  await page.getByLabel("Birthday (optional)").fill("1990-04-12");
  await page.getByLabel("Preferred call time (optional)").fill("10:30");
  await page.getByRole("radio", { name: "Team" }).check();
  await page.getByLabel("Company").fill("Example Ltd");
  await page.getByLabel("Seats").selectOption({ label: "Up to 5" });
  await page.getByLabel("Topics").selectOption(["api", "ui"]);
  await page.getByLabel("Favourite colour").fill("#ff8800");
  const newsletter = page.getByRole("switch", { name: "Newsletter" });
  await newsletter.check();
  await expect(newsletter).toBeChecked();
  await page.getByLabel("I accept the terms").check();
  await page.getByRole("button", { name: "Create account" }).click();

  await expect(page).toHaveURL(/\/app\/welcome$/);
  await expect(page.getByRole("status")).toHaveText(
    "Your account for new.user@example.test is ready.",
  );
});
