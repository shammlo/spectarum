import { defineResource } from "@spectarum/core";
import { zod } from "@spectarum/data/zod";
import { roles } from "../access/access.resource.ts";

/** An item of the plain list, `GET /staff/all`: what a dropdown of members needs. */
export const StaffOption = zod.object({
  id: zod.number(),
  name: zod.string(),
  email: zod.string(),
});

/** A row of the staff table: what `GET /staff` returns for each member. */
export const StaffRow = zod.object({
  id: zod.number(),
  name: zod.string(),
  email: zod.string(),
  roleId: zod.number(),
  status: zod.enum(["active", "suspended"]),
  createdAt: zod.string(),
});

/** The detail page: a row, with the role's name and when it last changed. */
export const StaffDetail = StaffRow.extend({
  role: zod.object({ id: zod.number(), name: zod.string() }).nullable(),
  updatedAt: zod.string(),
});

/** What the profile form sends, on create and on update. */
const StaffProfile = zod.object({
  name: zod.string({ faker: "person.fullName" }).min(1).max(100),
  email: zod.email({ unique: true }).max(254),
  roleId: zod.int(),
});

/** Create also takes a password; changing it later is an action of its own. */
const StaffCreate = StaffProfile.extend({ password: zod.string().min(8) });

/**
 * Everything true of staff, one operation at a time. Its actions (change password, assign
 * role, change status) are in `staff.actions.ts`.
 */
export const staff = defineResource({
  platform: "admin",
  path: "/staff",
  // Each member gets one of the roles the API already has; nothing is created for it.
  dependsOn: { roleId: roles.existing() },
  // The plain list other pages use (a "member" dropdown): every member, three fields, no pages.
  list: { endpoint: "GET /all", response: StaffOption, permission: "staff.view" },
  // The data table: rows, with search, filters, sort headers and pages.
  table: {
    response: StaffRow,
    permission: "staff.view",
    search: ["name", "email"],
    filters: { status: "choices", roleId: "id" },
    ordering: ["name", "email", "createdAt"],
    defaultOrdering: "id",
    pagination: true,
    rejects: true,
  },
  // The detail page.
  retrieve: { response: StaffDetail, permission: "staff.view" },
  // The requests it must reject come from the body: one per rule, "rejects duplicate email"
  // (it is unique) and "rejects unknown roleId" (dependsOn fills it). Add only what a schema
  // cannot know in `invalid`.
  create: { body: StaffCreate, permission: ["staff.add", "roles.view"] },
  // Update sends the profile without a password; having its own body, it gets its own cases.
  // It moves the member to the Viewer role: its own `roleId`, over the resource's.
  update: {
    body: StaffProfile,
    permission: ["staff.change", "roles.view"],
    dependsOn: { roleId: roles.existing({ where: { name: "Viewer" } }) },
  },
  delete: { permission: "staff.delete" },
});
