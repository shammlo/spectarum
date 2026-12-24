import { formSuite } from "@spectarum/appium";
import { register } from "@spectarum/vitest";
import { editCategoryForm } from "../forms/edit-category.form.ts";
import { app } from "./app.ts";

// Opens spectarum-demo://app/categories/<id>/edit for a category made through the demo API.
register([formSuite(editCategoryForm, { app, link: "spectarum-demo://app" })]);
