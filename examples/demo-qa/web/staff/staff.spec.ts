import { register } from "@spectarum/playwright";
import { detailSuite, formSuite, tableSuite } from "@spectarum/playwright/forms";
import { signIn } from "../sign-in.ts";
import { staffAddForm, staffDetail, staffEditForm, staffTable } from "./staff.pages.ts";

// The whole staff page in the browser: the data table, the add and edit dialogs and the detail
// page, on records each case creates through the API and deletes afterwards.
register([
  tableSuite(staffTable, { signIn, tags: ["pages"], a11y: true }),
  detailSuite(staffDetail, { signIn, tags: ["pages"], a11y: true }),
  formSuite(staffAddForm, { signIn, tags: ["forms"], a11y: true }),
  formSuite(staffEditForm, {
    signIn,
    tags: ["forms"],
    a11y: true,
    skip: { "rejects missing roleId": "a member always has a role; the dialog cannot clear it" },
  }),
]);
