import { formSpec, multiselect, tableSpec, text } from "@spectarum/ui";
import { roles } from "../../api/admin/access/access.resource.ts";

// The React app's roles: a list of every role, and the role page, a name and a grid of
// permission checkboxes, each named with its area ("Products: view").

export const rolesTable = tableSpec({
  url: "/app/roles",
  resource: roles,
  // The page shows the plain list: every role, no search or pages.
  from: "list",
  row: "name",
  columns: { name: "Name" },
  search: false,
  pagination: false,
  rowMenu: "Actions",
  delete: { success: { text: "Deleted 1 role." } },
  permissions: { "Add role": "roles.add", Edit: "roles.change" },
});

const fields = {
  name: text(),
  // The fieldset of checkboxes, by its legend: these two are ticked, every other cleared.
  permissions: multiselect({ value: ["Products: view", "Categories: view"] }),
};

export const roleAddForm = formSpec({
  name: "role add form",
  url: "/app/roles/new",
  resource: roles,
  fields,
  submit: { name: "Add role" },
  success: { text: /^Role ".+" added\.$/ },
});

export const roleEditForm = formSpec({
  name: "role edit form",
  url: "/app/roles/:id/edit",
  resource: roles,
  fields,
  submit: { name: "Save role" },
  success: { text: /^Role ".+" updated\.$/ },
});
