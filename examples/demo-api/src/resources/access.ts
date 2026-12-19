import { Hono } from "hono";
import { readJson } from "../auth.ts";
import type { AppEnv } from "../context.ts";
import { conflict, type FieldError, validationError } from "../errors.ts";
import { PERMISSIONS, type Role, type Store, type User } from "../store.ts";
import { validateObject } from "../validate.ts";
import { findById } from "./crud.ts";

/** `GET /permissions`: every permission code, for clients that build roles. */
export const permissions = new Hono<AppEnv>().get("/", (c) =>
  c.json({ data: PERMISSIONS.map((codename) => ({ codename })) }),
);

/** Roles: a name and a list of permission codes. */
export const roles = new Hono<AppEnv>()
  .on("GET", ["/", "/list"], (c) => c.json({ data: [...c.var.store.roles.values()] }))
  .get("/:id{[0-9]+}", (c) => c.json({ data: findById(c.var.store.roles, c.req.param("id")) }))
  .post("/", async (c) => {
    const role = await writeRole(c.var.store, await readJson(c.req.raw));
    return c.json({ data: role }, 201, { "x-content-id": String(role.id) });
  })
  .put("/:id{[0-9]+}", async (c) => {
    const existing = findById(c.var.store.roles, c.req.param("id"));
    return c.json({ data: await writeRole(c.var.store, await readJson(c.req.raw), existing) });
  })
  .delete("/:id{[0-9]+}", (c) => {
    const store = c.var.store;
    const role = findById(store.roles, c.req.param("id"));
    if ([...store.users.values()].some((user) => user.role_id === role.id)) {
      throw conflict("Cannot delete a role that users still have.", "protected");
    }
    store.roles.delete(role.id);
    return c.body(null, 204);
  });

/** Users: passwords are write-only. */
export const users = new Hono<AppEnv>()
  .on("GET", ["/", "/list"], (c) =>
    c.json({ data: [...c.var.store.users.values()].map(publicUser) }),
  )
  .get("/:id{[0-9]+}", (c) =>
    c.json({ data: publicUser(findById(c.var.store.users, c.req.param("id"))) }),
  )
  .post("/", async (c) => {
    const store = c.var.store;
    const { value, errors } = validateObject(await readJson(c.req.raw), {
      email: { type: "string", required: true, maxLength: 254 },
      password: { type: "string", required: true, minLength: 8 },
      name: { type: "string", maxLength: 100, default: "" },
      role_id: { type: "integer", required: true },
    });
    if (typeof value.email === "string") {
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value.email)) {
        errors.push({ path: ["email"], code: "invalid", message: "Enter a valid email address." });
      } else if ([...store.users.values()].some((user) => user.email === value.email)) {
        errors.push({
          path: ["email"],
          code: "unique",
          message: "user with this email already exists.",
        });
      }
    }
    if (typeof value.role_id === "number" && !store.roles.has(value.role_id)) {
      errors.push({
        path: ["role_id"],
        code: "does_not_exist",
        message: `Invalid pk "${value.role_id}" - object does not exist.`,
      });
    }
    if (errors.length > 0) throw validationError(errors);

    const at = store.timestamp();
    const user: User = {
      id: store.nextId("users"),
      email: value.email as string,
      password: value.password as string,
      name: value.name as string,
      role_id: value.role_id as number,
      status: "active",
      avatar_url: null,
      created_at: at,
      updated_at: at,
    };
    store.users.set(user.id, user);
    return c.json({ data: publicUser(user) }, 201, { "x-content-id": String(user.id) });
  })
  .delete("/:id{[0-9]+}", (c) => {
    const store = c.var.store;
    const user = findById(store.users, c.req.param("id"));
    if (user.id === c.var.user.id) throw conflict("You cannot delete yourself.", "protected");
    store.users.delete(user.id);
    store.endSessions(user.id);
    return c.body(null, 204);
  });

function publicUser({ password: _password, ...user }: User) {
  return user;
}

async function writeRole(store: Store, body: unknown, existing?: Role): Promise<Role> {
  const { value, errors } = validateObject(body, {
    name: { type: "string", required: true, maxLength: 100 },
  });
  const raw = (body ?? {}) as { permissions?: unknown };
  const granted = raw.permissions;
  errors.push(...permissionErrors(granted));
  if (
    typeof value.name === "string" &&
    [...store.roles.values()].some((role) => role.name === value.name && role.id !== existing?.id)
  ) {
    errors.push({ path: ["name"], code: "unique", message: "role with this name already exists." });
  }
  if (errors.length > 0) throw validationError(errors);

  const at = store.timestamp();
  const role: Role = {
    id: existing?.id ?? store.nextId("roles"),
    name: value.name as string,
    permissions: [...new Set(granted as string[])],
    created_at: existing?.created_at ?? at,
    updated_at: at,
  };
  store.roles.set(role.id, role);
  return role;
}

function permissionErrors(granted: unknown): FieldError[] {
  if (granted === undefined) {
    return [{ path: ["permissions"], code: "required", message: "This field is required." }];
  }
  if (!Array.isArray(granted)) {
    return [
      {
        path: ["permissions"],
        code: "not_a_list",
        message: `Expected a list of items but got type "${typeof granted}".`,
      },
    ];
  }
  return granted.flatMap((permission, index): FieldError[] =>
    typeof permission === "string" && PERMISSIONS.includes(permission)
      ? []
      : [
          {
            path: ["permissions", index],
            code: "invalid_choice",
            message: `"${String(permission)}" is not a valid choice.`,
          },
        ],
  );
}
