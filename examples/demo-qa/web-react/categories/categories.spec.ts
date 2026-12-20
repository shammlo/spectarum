import { register } from "@spectarum/playwright";
import { formSuite, tableSuite } from "@spectarum/playwright/forms";
import { signIn } from "../../web/sign-in.ts";
import { categoriesTable, categoryEditForm } from "./categories.pages.ts";

register([
  tableSuite(categoriesTable, { signIn, tags: ["pages"], a11y: true }),
  formSuite(categoryEditForm, {
    signIn,
    tags: ["forms"],
    a11y: true,
    // The success message echoes the saved name: it must show as text, and run nothing.
    unsafeText: { fields: ["name", "description"] },
  }),
]);
