import { detailSpec, email, formSpec, password, select, tableSpec, text } from "@spectarum/ui";
import { roles } from "../../api/admin/access/access.resource.ts";
import { staff } from "../../api/admin/staff/staff.resource.ts";

// The staff page of the demo web app: its data table, its add and edit dialogs, and a member's
// detail page. What the table can search, filter and sort is the `staff` resource's `table`.

/**
 * The React app puts a row's Edit and Delete in an "Actions" menu; the plain HTML one shows
 * them in the row. playwright.react.config.ts sets DEMO_WEB_KIT.
 */
const rowMenu = process.env.DEMO_WEB_KIT === "react" ? "Actions" : undefined;

const status = (member: { status?: unknown }) =>
  member.status === "active" ? "Active" : "Suspended";

/** A role's name, read through the API: the table and the detail page show it by name. */
const roleName = async (
  member: { roleId?: unknown },
  { retrieve }: { retrieve: (resource: typeof roles, id: number) => Promise<{ name?: unknown }> },
) => String((await retrieve(roles, member.roleId as number)).name);

export const staffTable = tableSpec({
  url: "/app/staff",
  resource: staff,
  row: "email",
  columns: {
    name: "Name",
    email: "Email",
    roleId: { label: "Role", text: roleName as never },
    status: { label: "Status", text: status },
    createdAt: { label: "Created", text: (member) => String(member.createdAt).slice(0, 10) },
  },
  filters: {
    status: select({ label: "Status" }),
    roleId: select({ label: "Role", optionLabel: (role) => String(role.name) }),
  },
  detail: "/app/staff/:id",
  ...(rowMenu && { rowMenu }),
  delete: { success: { text: "Staff member deleted." } },
  permissions: { "Add staff": "staff.add", Edit: "staff.change", Delete: "staff.delete" },
  denied: { text: /do not have permission/ },
});

export const staffDetail = detailSpec({
  url: "/app/staff/:id",
  resource: staff,
  values: {
    name: "Name",
    email: "Email",
    role: { label: "Role", text: (member) => String((member.role as { name: string }).name) },
    status: { label: "Status", text: status },
  },
  denied: { text: /do not have permission/ },
});

const profile = {
  name: text(),
  email: email(),
  roleId: select({ label: "Role", optionLabel: (role) => String(role.name) }),
};

/** "Add staff" opens the form in a dialog. */
export const staffAddForm = formSpec({
  name: "staff add form",
  url: "/app/staff",
  open: { name: "Add staff" },
  resource: staff,
  fields: { ...profile, password: password() },
  submit: { name: "Save" },
  success: { text: "Staff member added." },
});

/** A row's "Edit" opens the same dialog for that member, without the password. */
export const staffEditForm = formSpec({
  name: "staff edit form",
  url: "/app/staff",
  open: { name: "Edit", row: "email", ...(rowMenu && { menu: rowMenu }) },
  resource: staff,
  fields: profile,
  submit: { name: "Save" },
  success: { text: "Staff member updated." },
});
