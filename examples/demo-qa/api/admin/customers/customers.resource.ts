import { defineResource } from "@spectarum/core";
import { zod } from "@spectarum/data/zod";

/** A customer as the API returns it. */
export const Customer = zod.object({
  id: zod.number(),
  name: zod.string(),
  email: zod.string(),
  phone: zod.string().nullable(),
  city: zod.string().nullable(),
  createdAt: zod.string(),
});

/** Who orders are for: a data table, with add and edit in a dialog. */
export const customers = defineResource({
  platform: "admin",
  path: "/customers",
  versioned: true, // an update from an old ETag is refused
  table: {
    response: Customer,
    permission: "customers.view",
    search: ["name", "email", "city"],
    ordering: ["name", "createdAt"],
    defaultOrdering: "name",
    // Asked for more than 100 rows, the API still answers 100, and says so.
    pagination: { maxSize: 100, size: "meta.page_size" },
    // The API also lists what the table can do, at GET /customers/meta: every search field,
    // filter and ordering it names is checked too, even ones not stated here.
    meta: "/meta",
  },
  retrieve: { response: Customer, permission: "customers.view" },
  create: {
    body: zod.object({
      name: zod.string({ faker: "person.fullName" }).min(1).max(100),
      // Unique: the API refuses a second customer with the same email.
      email: zod.email({ unique: true }).max(254),
      phone: zod.string().max(30).nullable().optional(),
      city: zod.string({ faker: "location.city" }).max(100).nullable().optional(),
    }),
    permission: "customers.add",
  },
  update: { permission: "customers.change" },
  patch: true,
  delete: { permission: "customers.delete" },
});
