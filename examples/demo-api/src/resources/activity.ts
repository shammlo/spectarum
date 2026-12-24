import { Hono, type MiddlewareHandler } from "hono";
import type { AppEnv } from "../context.ts";
import { type ListConfig, listMeta, paginate } from "../list.ts";
import type { Activity } from "../store.ts";

const WRITES = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/** What a successful request did, from its method and path: `POST /products/7/publish`. */
function describe(
  method: string,
  path: string,
): { resource: string; id: number | null; action: string } | null {
  // The path under /api/v1: `products/7/publish`, `orders/3/notes/2`, `auth/me/password`.
  const parts = path
    .replace(/^\/api\/v1\//, "")
    .split("/")
    .filter(Boolean);
  const [resource, ...rest] = parts;
  // Everyone who reads the log would see the names of other people's private views.
  if (!resource || resource === "jobs" || resource === "saved-views") return null;
  if (resource === "auth") {
    // Only the profile's own changes; signing in is not a change.
    if (rest[0] !== "me") return null;
    const what = rest[1] ? `changed ${rest[1]}` : "updated profile";
    return { resource: "profile", id: null, action: what };
  }
  const id = rest[0] && /^\d+$/.test(rest[0]) ? Number(rest[0]) : null;
  const tail = rest.slice(id === null ? 0 : 1);
  if (resource === "products" && tail[0] === "trash") {
    return { resource, id: Number(tail[1]) || null, action: "deleted for good" };
  }
  if (tail.length > 0) {
    // An action (`publish`, `restore`, `import`) or a nested record (`notes`).
    const nested = tail[0] === "notes";
    const verb = method === "DELETE" ? "deleted" : method === "POST" ? "added" : "updated";
    return {
      resource,
      id,
      action: nested ? `${verb} a note` : (tail[0] ?? "").replaceAll("-", " "),
    };
  }
  const action =
    method === "POST"
      ? "created"
      : method === "DELETE"
        ? resource === "products"
          ? "moved to trash"
          : "deleted"
        : "updated";
  return { resource, id, action };
}

/**
 * Records every change made through the API, after it succeeds: who, what, which record. Put
 * it in front of the routes it watches.
 */
export function recordActivity(): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    await next();
    if (!WRITES.has(c.req.method) || c.res.status >= 400) return;
    const user = c.get("user");
    if (!user) return;
    const found = describe(c.req.method, c.req.path);
    if (!found) return;
    let id = found.id;
    let name: string | null = null;
    // The record's name, when the response has one: "Desk Lamp", not "product 1".
    if (c.res.headers.get("content-type")?.includes("application/json")) {
      const body = (await c.res
        .clone()
        .json()
        .catch(() => null)) as {
        data?: { id?: unknown; name?: unknown; email?: unknown };
      } | null;
      const data = body?.data;
      if (typeof data?.name === "string") name = data.name;
      else if (typeof data?.email === "string") name = data.email;
      if (id === null && found.action === "created" && typeof data?.id === "number") id = data.id;
    }
    const store = c.var.store;
    const entry: Activity = {
      id: store.nextId("activity"),
      actor_id: user.id,
      actor_name: user.name,
      action: found.action,
      resource: found.resource,
      object_id: id,
      object_name: name,
      created_at: store.timestamp(),
    };
    store.activity.set(entry.id, entry);
  };
}

const LIST: ListConfig<Activity> = {
  search: ["actor_name", "object_name", "action", "resource"],
  ordering: ["id", "created_at"],
  filters: { actor_id: { type: "integer" }, resource: { type: "string" } },
  defaultOrdering: "-id",
  dateRange: "created_at",
};

/** `GET /activity`: the log, newest first, by person, collection and day. Read only. */
export const activity = new Hono<AppEnv>()
  .on("GET", ["/", "/list"], (c) => c.json(paginate(c, c.var.store.activity.values(), LIST)))
  .get("/meta", (c) => c.json(listMeta(LIST)));
