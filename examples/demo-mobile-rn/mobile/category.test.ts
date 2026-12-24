import { formSuite } from "@spectarum/appium";
import { register } from "@spectarum/vitest";
import { categoryForm } from "../forms/category.form.ts";
import { app } from "./app.ts";

// The form opens from the signup screen's "New category" link, after each restart.
register([
  formSuite(categoryForm, {
    app,
    createdBy: ["name"],
    offline: { text: /the api cannot be reached/i },
    rotate: true,
    background: true,
    unsavedChanges: true,
    a11y: true,
  }),
]);
