import { crudSuite, defineResource } from "@spectarum/core";
import { zod } from "@spectarum/data/zod";
import { register } from "@spectarum/playwright";
import { formSuite, tableSuite } from "@spectarum/playwright/forms";
import { formSpec, tableSpec, text } from "@spectarum/ui";

const notes = defineResource({
  platform: "api",
  path: "/notes",
  table: { permission: "notes.view" },
  create: { body: zod.object({ title: zod.string().max(40) }), permission: "notes.add" },
});
const signIn = { storage: "localStorage", key: "token" } as const;
const form = formSpec({
  name: "note form",
  url: "/notes/new",
  resource: notes,
  fields: { title: text() },
  submit: { name: "Save" },
  success: { text: "Saved" },
});
const table = tableSpec({
  name: "notes",
  row: "title",
  url: "/notes",
  resource: notes,
  columns: { title: "Title" },
});

register([
  crudSuite(notes, { title: "api, as the config says", table: false }),
  crudSuite(notes, {
    title: "api, none",
    table: false,
    unauthenticated: false,
    permissions: false,
  }),
  formSuite(form, { title: "form, as the config says" }),
  formSuite(form, { title: "form, none", a11y: false, boundaries: false, keyboard: false }),
  tableSuite(table, { signIn, title: "table, as the config says" }),
]);
