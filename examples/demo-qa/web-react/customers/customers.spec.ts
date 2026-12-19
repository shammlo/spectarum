import { register } from "@spectarum/playwright";
import { formSuite, tableSuite } from "@spectarum/playwright/forms";
import { signIn } from "../../web/sign-in.ts";
import { customerAddForm, customerEditForm, customersTable } from "./customers.pages.ts";

register([
  tableSuite(customersTable, { signIn, tags: ["pages"], a11y: true }),
  formSuite(customerAddForm, { signIn, tags: ["forms"], a11y: true }),
  formSuite(customerEditForm, { signIn, tags: ["forms"], a11y: true }),
]);
