import { Hono } from "hono";
import { readJson } from "../auth.ts";
import type { AppEnv } from "../context.ts";
import { conflict, type FieldError, validationError } from "../errors.ts";
import { type ListConfig, listMeta, paginate } from "../list.ts";
import { STAFF_STATUSES, type Store, type User } from "../store.ts";
import { type ObjectSpec, validateObject } from "../validate.ts";
import { findById } from "./crud.ts";
import { checkImage, readBody, readImage, saveImage } from "./media.ts";

/**
 * Staff: the people who sign in, as an admin's staff page shows them. The same people as
 * `/users`, with what a staff page needs:
 *
 * - the data table (`GET /`) returns rows; the detail page (`GET /:id`) returns more, with the
 *   role's name;
 * - a plain list for dropdowns (`GET /all`);
 * - create takes a password, update does not: it has its own action, as do the role and status,
 *   each behind a permission of its own.
 */

/** A data table row. */
function row({ id, name, email, role_id, status, avatar_url, created_at }: User) {
  return { id, name, email, role_id, status, avatar_url, created_at };
}

/** The detail page: a row, plus the role it has and when it last changed. */
function detail(store: Store, user: User) {
  const role = store.roles.get(user.role_id);
  return {
    ...row(user),
    role: role ? { id: role.id, name: role.name } : null,
    updated_at: user.updated_at,
  };
}

const LIST: ListConfig<ReturnType<typeof row>> = {
  search: ["name", "email"],
  ordering: ["id", "name", "email", "created_at"],
  filters: {
    status: { type: "string", choices: STAFF_STATUSES },
    role_id: { type: "integer" },
  },
  defaultOrdering: "id",
};

const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

const PROFILE: ObjectSpec = {
  name: { type: "string", required: true, maxLength: 100 },
  email: { type: "string", required: true, maxLength: 254 },
  role_id: { type: "integer", required: true },
};

const CREATE: ObjectSpec = {
  ...PROFILE,
  password: { type: "string", required: true, minLength: 8 },
};

/** Unique email and an existing role, the rules a schema cannot check. */
export function checkProfile(
  store: Store,
  input: Record<string, unknown>,
  existing?: User,
): FieldError[] {
  const errors: FieldError[] = [];
  if (typeof input.email === "string") {
    if (!EMAIL.test(input.email)) {
      errors.push({ path: ["email"], code: "invalid", message: "Enter a valid email address." });
    } else if (
      [...store.users.values()].some(
        (user) => user.email === input.email && user.id !== existing?.id,
      )
    ) {
      errors.push({
        path: ["email"],
        code: "unique",
        message: "staff member with this email already exists.",
      });
    }
  }
  if (typeof input.role_id === "number" && !store.roles.has(input.role_id)) {
    errors.push({
      path: ["role_id"],
      code: "does_not_exist",
      message: `Invalid pk "${input.role_id}" - object does not exist.`,
    });
  }
  return errors;
}

export const staff = new Hono<AppEnv>()
  .get("/", (c) => {
    const store = c.var.store;
    return c.json(paginate(c, [...store.users.values()].map(row), LIST));
  })
  .get("/all", (c) =>
    c.json([...c.var.store.users.values()].map(({ id, name, email }) => ({ id, name, email }))),
  )
  .get("/meta", (c) => c.json(listMeta(LIST)))
  .get("/:id{[0-9]+}", (c) => {
    const store = c.var.store;
    return c.json({ data: detail(store, findById(store.users, c.req.param("id"))) });
  })
  // JSON, or multipart with an optional `avatar` beside the fields: one request, so a bad
  // picture is a field error like the others and nothing is saved.
  .post("/", async (c) => {
    const store = c.var.store;
    const { input, files } = await readBody(c.req.raw, ["avatar"]);
    const avatar = files.avatar;
    const { value, errors } = validateObject(input, CREATE);
    errors.push(...checkProfile(store, value));
    if (avatar) errors.push(...checkImage(avatar, "avatar"));
    if (errors.length > 0) throw validationError(errors);
    const at = store.timestamp();
    const user: User = {
      id: store.nextId("users"),
      name: value.name as string,
      email: value.email as string,
      password: value.password as string,
      role_id: value.role_id as number,
      status: "active",
      avatar_url: null,
      created_at: at,
      updated_at: at,
    };
    if (avatar) user.avatar_url = await saveImage(store, "avatars", user.id, avatar);
    store.users.set(user.id, user);
    return c.json({ data: detail(store, user) }, 201, { "x-content-id": String(user.id) });
  })
  // Multipart, like a category's image: `avatar`, a PNG, JPEG or WebP up to 1 MB.
  .post("/:id{[0-9]+}/avatar", async (c) => {
    const store = c.var.store;
    const user = findById(store.users, c.req.param("id"));
    const file = await readImage(c, "avatar");
    user.avatar_url = await saveImage(store, "avatars", user.id, file);
    user.updated_at = store.timestamp();
    return c.json({ data: detail(store, user) });
  })
  .put("/:id{[0-9]+}", async (c) => editProfile(c.var.store, c.req.param("id"), c.req.raw, false))
  .patch("/:id{[0-9]+}", async (c) => editProfile(c.var.store, c.req.param("id"), c.req.raw, true))
  .delete("/:id{[0-9]+}", (c) => {
    const store = c.var.store;
    const user = findById(store.users, c.req.param("id"));
    if (user.id === c.var.user.id) throw conflict("You cannot delete yourself.", "protected");
    store.users.delete(user.id);
    store.endSessions(user.id);
    return c.body(null, 204);
  })
  // Signs the member out everywhere: only the new password works from now on.
  .post("/:id{[0-9]+}/change-password", async (c) => {
    const store = c.var.store;
    const user = findById(store.users, c.req.param("id"));
    const { value, errors } = validateObject(await readJson(c.req.raw), {
      password: { type: "string", required: true, minLength: 8 },
    });
    if (errors.length > 0) throw validationError(errors);
    user.password = value.password as string;
    user.updated_at = store.timestamp();
    store.endSessions(user.id);
    return c.json({ data: detail(store, user) });
  })
  .post("/:id{[0-9]+}/assign-role", async (c) => {
    const store = c.var.store;
    const user = findById(store.users, c.req.param("id"));
    const { value, errors } = validateObject(await readJson(c.req.raw), {
      role_id: { type: "integer", required: true },
    });
    errors.push(...checkProfile(store, value));
    if (errors.length > 0) throw validationError(errors);
    user.role_id = value.role_id as number;
    user.updated_at = store.timestamp();
    return c.json({ data: detail(store, user) });
  })
  // A suspended member is signed out and cannot sign in; asking for the status it has is a 409.
  .post("/:id{[0-9]+}/change-status", async (c) => {
    const store = c.var.store;
    const user = findById(store.users, c.req.param("id"));
    const { value, errors } = validateObject(await readJson(c.req.raw), {
      status: { type: "string", required: true, choices: STAFF_STATUSES },
    });
    if (errors.length > 0) throw validationError(errors);
    if (user.id === c.var.user.id) {
      throw conflict("You cannot change your own status.", "protected");
    }
    if (user.status === value.status) {
      throw conflict(`The staff member is already ${user.status}.`, "invalid_state");
    }
    user.status = value.status as User["status"];
    user.updated_at = store.timestamp();
    if (user.status === "suspended") store.endSessions(user.id);
    return c.json({ data: detail(store, user) });
  });

async function editProfile(
  store: Store,
  rawId: string,
  request: Request,
  partial: boolean,
): Promise<Response> {
  const user = findById(store.users, rawId);
  const { value, errors } = validateObject(await readJson(request), PROFILE, { partial });
  errors.push(...checkProfile(store, value, user));
  if (errors.length > 0) throw validationError(errors);
  Object.assign(user, value, { updated_at: store.timestamp() });
  return Response.json({ data: detail(store, user) });
}
