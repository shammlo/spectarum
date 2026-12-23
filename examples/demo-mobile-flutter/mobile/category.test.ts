import { formSuite } from "@spectarum/appium";
import { register } from "@spectarum/vitest";
import { categoryForm } from "@spectarum-examples/demo-mobile-rn/forms/category.form.ts";
import { app } from "./app.ts";

register([
  formSuite(categoryForm, {
    app,
    createdBy: ["name"],
    offline: { text: /the api cannot be reached/i },
    rotate: true,
    background: true,
    // Flutter draws its own dialog, which has none of the ids of Android's.
    unsavedChanges: { text: "Discard changes?" },
    a11y: true,
  }),
]);
