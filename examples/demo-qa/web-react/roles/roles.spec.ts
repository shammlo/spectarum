import { expect, register } from "@spectarum/playwright";
import { formSuite, tableSuite } from "@spectarum/playwright/forms";
import { signIn } from "../../web/sign-in.ts";
import { roleAddForm, roleEditForm, rolesTable } from "./roles.pages.ts";

register([
  tableSuite(rolesTable, { signIn, tags: ["pages"], a11y: true }),
  formSuite(roleAddForm, {
    signIn,
    tags: ["forms"],
    a11y: true,
    cases: [
      {
        title: "grants the permissions ticked, and a whole area with its checkbox",
        async run(form, { page }) {
          const created = page.waitForResponse(
            (r) => r.request().method() === "POST" && r.url().endsWith("/api/v1/roles"),
          );
          await form.fill({ permissions: ["Products: view"] });
          // The area's checkbox grants every permission of the area.
          await page.getByRole("checkbox", { name: "Orders", exact: true }).check();
          await form.submit();
          await form.expectAccepted();
          const role = (await (await created).json()).data;
          expect([...role.permissions].sort()).toEqual([
            "orders.add",
            "orders.change",
            "orders.delete",
            "orders.view",
            "products.view",
          ]);
        },
      },
    ],
  }),
  formSuite(roleEditForm, { signIn, tags: ["forms"], a11y: true }),
]);
