import { defineResource } from "@spectarum/core";
import { zod } from "@spectarum/data/zod";

/** A role: a name and the permission codes it grants. */
export const Role = zod.object({
  id: zod.number(),
  name: zod.string(),
  permissions: zod.array(zod.string()),
});

/**
 * Roles, which `access.ts` also uses to provision users with exact permissions. A role someone
 * still has cannot be deleted (409).
 */
export const roles = defineResource({
  platform: "admin",
  path: "/roles",
  list: { response: Role, permission: "roles.view" },
  retrieve: { response: Role, permission: "roles.view" },
  create: {
    body: zod.object({
      name: zod.string({ unique: "role" }).min(1).max(100),
      // A role may grant nothing yet.
      permissions: zod.array(zod.string()).optional(),
    }),
    permission: "roles.add",
  },
  // A role a test makes: a name of its own and one read permission. The schema cannot list
  // the permission codes the API knows.
  sample: ({ unique }) => ({ name: unique("role"), permissions: ["products.view"] }),
  update: { permission: "roles.change" },
  delete: { permission: "roles.delete" },
});

/** A user as the API returns it: the password is write-only. */
export const User = zod.object({
  id: zod.number(),
  email: zod.string(),
  name: zod.string(),
  roleId: zod.number(),
});

/** Accounts that sign in: an email, a password and a role. */
export const users = defineResource({
  platform: "admin",
  path: "/users",
  // Each user gets a role of its own.
  dependsOn: { roleId: roles },
  list: { response: User, permission: "users.view" },
  retrieve: { response: User, permission: "users.view" },
  create: {
    body: zod.object({
      email: zod.email({ unique: true }).max(254),
      password: zod.string().min(8),
      name: zod.string({ faker: "person.fullName" }).max(100).optional(),
      roleId: zod.int(),
    }),
    permission: ["users.add", "roles.view"],
  },
  delete: { permission: "users.delete" },
});
