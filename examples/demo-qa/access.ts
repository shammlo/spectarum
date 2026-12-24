import { auth, defineAccess, env } from "@spectarum/core";
import { roles, users } from "./api/admin/access/access.resource.ts";

/**
 * Every permission the admin API checks, registered in spectarum.config.ts: an operation's
 * `permission` and `as([...])` autocomplete them, and a misspelt one is a type error.
 */
export type AdminPermission =
  | `${"categories" | "products" | "orders" | "customers" | "roles" | "users" | "staff"}.${"view" | "add" | "change" | "delete"}`
  | "staff.change_password"
  | "staff.assign_role"
  | "staff.change_status"
  | "price_list.view"
  | "price_list.change"
  | `pricing_profiles.${"view" | "add" | "change" | "delete"}`
  | "activity.view";

/** Demo-only password for provisioned users; they live in the demo's memory and nowhere else. */
const PASSWORD = "Pa55word!";

const customer = (email: string, password: string) =>
  auth.login({
    path: "/auth/login",
    credentials: { email: env(email), password: env.secret(password) },
  });

/**
 * How to get a user with exactly some permissions: a role with them, then a user with that
 * role. Spectarum does this once per worker per permission set and deletes both afterwards.
 */
export const access = defineAccess({
  platform: "admin",
  permissions: async ({ http }) => {
    const res = await http.get("/permissions", { expect: 200 });
    return (res.body as { codename: string }[]).map((p) => p.codename);
  },
  provision: async ({ create, permissions, unique }) => {
    const role = await create(roles, { name: unique("role"), permissions: [...permissions] });
    const email = `${unique("user")}@example.test`;
    await create(users, { email, password: PASSWORD, roleId: role.id });
    return { email, password: PASSWORD };
  },
  login: (credentials) => auth.login({ path: "/auth/login", credentials }),
  // Two customers, on an API of their own: what one orders, the other must not see.
  personas: {
    lena: { platform: "customer", auth: customer("CUSTOMER_EMAIL", "CUSTOMER_PASSWORD") },
    omar: {
      platform: "customer",
      auth: customer("OTHER_CUSTOMER_EMAIL", "OTHER_CUSTOMER_PASSWORD"),
    },
  },
});
