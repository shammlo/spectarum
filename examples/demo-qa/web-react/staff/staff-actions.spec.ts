import { register } from "@spectarum/playwright";
import { formSuite } from "@spectarum/playwright/forms";
import { signIn } from "../../web/sign-in.ts";
import { assignRoleForm, changePasswordForm } from "./staff-actions.pages.ts";

register([
  formSuite(changePasswordForm, { signIn, tags: ["forms"], a11y: true }),
  formSuite(assignRoleForm, {
    signIn,
    tags: ["forms"],
    a11y: true,
    skip: { "rejects missing roleId": "a member always has a role; the dialog starts with theirs" },
  }),
]);
