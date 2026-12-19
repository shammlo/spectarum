import { formSpec, password, select } from "@spectarum/ui";
import { roles } from "../../api/admin/access/access.resource.ts";
import { assignRole, changePassword } from "../../api/admin/staff/staff.actions.ts";

// The dialogs on a staff member's page, each bound to the staff action it sends. Each case
// makes the member through the API, as the action's own tests do, and opens their page.

export const changePasswordForm = formSpec({
  name: "change password dialog",
  url: "/app/staff/:id",
  open: { name: "Change password" },
  action: changePassword,
  fields: { password: password({ label: "New password" }) },
  // The dialog's own button, inside it, has the same name as the one that opens it.
  submit: { name: "Change password" },
  success: { text: /^Password changed\./ },
});

export const assignRoleForm = formSpec({
  name: "assign role dialog",
  url: "/app/staff/:id",
  open: { name: "Assign role" },
  action: assignRole,
  fields: {
    // The role the action's sample made, picked by its name.
    roleId: select({ label: "Role", resource: roles, optionLabel: (role) => String(role.name) }),
  },
  submit: { name: "Assign role" },
  success: { text: / is now / },
});
