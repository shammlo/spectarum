import { z } from "zod";
import { auth, defineAccess, defineResource } from "../../src/index.js";

const PASSWORD = "Pa55word!";

export const roles = defineResource({
  platform: "admin",
  path: "/roles",
  list: true,
  retrieve: {
    response: z.object({ id: z.number(), name: z.string(), permissions: z.array(z.string()) }),
  },
  create: true,
  update: true,
  delete: true,
});

export const users = defineResource({
  platform: "admin",
  path: "/users",
  list: true,
  retrieve: { response: z.object({ id: z.number(), email: z.string(), roleId: z.number() }) },
  create: true,
  delete: true,
});

/** How many users `access` provisioned, for tests that check caching. */
export const stats = { provisioned: 0 };

/** Provisions demo API users through its roles and users endpoints. */
export const access = defineAccess({
  platform: "admin",
  permissions: async ({ http }) => {
    const res = await http.get("/permissions", { expect: 200 });
    return (res.body as { codename: string }[]).map((p) => p.codename);
  },
  provision: async ({ create, permissions, unique }) => {
    stats.provisioned += 1;
    const role = await create(roles, { name: unique("role"), permissions });
    const email = `${unique("user")}@example.test`;
    await create(users, { email, password: PASSWORD, roleId: role.id });
    return { email, password: PASSWORD };
  },
  login: (credentials) => auth.login({ path: "/auth/login", credentials }),
});
