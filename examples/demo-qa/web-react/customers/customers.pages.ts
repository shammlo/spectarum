import { email, formSpec, tableSpec, text } from "@spectarum/ui";
import { customers } from "../../api/admin/customers/customers.resource.ts";

// The React app's customers: a data table, with add and edit in a dialog.

const fields = {
  name: text(),
  email: email(),
  phone: text({ label: "Phone (optional)" }),
  city: text({ label: "City (optional)" }),
};

export const customersTable = tableSpec({
  url: "/app/customers",
  resource: customers,
  row: "email",
  columns: {
    name: "Name",
    email: "Email",
    city: { label: "City", text: (customer) => String(customer.city ?? "—") },
  },
  rowMenu: "Actions",
  delete: { success: { text: "Deleted 1 customer." } },
  columnToggle: "Columns",
  bulk: { action: /^Delete selected/ },
  summary: /(\d+) customers?/,
  keepsState: true,
  permissions: { "Add customer": "customers.add", Edit: "customers.change" },
  denied: { text: /do not have permission/ },
});

/** "Add customer" opens the form in a dialog. */
export const customerAddForm = formSpec({
  name: "customer add form",
  url: "/app/customers",
  open: { name: "Add customer" },
  resource: customers,
  fields,
  submit: { name: "Save" },
  success: { text: "Customer added." },
});

/** A row's "Edit", in its actions menu, opens the same dialog for that customer. */
export const customerEditForm = formSpec({
  name: "customer edit form",
  url: "/app/customers",
  open: { name: "Edit", row: "email", menu: "Actions" },
  resource: customers,
  fields,
  submit: { name: "Save" },
  success: { text: "Customer updated." },
});
