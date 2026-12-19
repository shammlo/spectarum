import { Hono } from "hono";
import type { AppEnv } from "../context.ts";
import { ApiError, type FieldError, notFound, validationError } from "../errors.ts";
import { type ListConfig, listMeta, paginate } from "../list.ts";
import type { Store } from "../store.ts";
import { type ObjectSpec, validateObject } from "../validate.ts";
import { checkImage, readBody, saveImage } from "./media.ts";

interface Timestamped {
  id: number;
  created_at: string;
  updated_at: string;
}

export interface CrudResource<T extends Timestamped> {
  /** Human name used in messages, e.g. "category". */
  readonly name: string;
  /** Id sequence key; must match the one used by the seed data. */
  readonly sequence: "categories" | "products" | "orders" | "customers";
  readonly table: (store: Store) => Map<number, T>;
  readonly spec: ObjectSpec;
  /** Server-managed fields every new record starts with (not accepted from clients). */
  readonly serverDefaults?: () => Partial<T>;
  readonly list: ListConfig<T>;
  /** Cross-record rules (unique, foreign keys). `existing` is set for updates. */
  readonly check?: (store: Store, input: Record<string, unknown>, existing?: T) => FieldError[];
  /** Throw an ApiError to block deletion (e.g. protected by references). */
  readonly beforeDelete?: (store: Store, item: T) => void;
  /**
   * Images a create or update may send beside the fields, as multipart: the form field, the
   * folder under `/media`, and the record's field that gets the image's URL.
   */
  readonly images?: Readonly<Record<string, { folder: string; urlField: keyof T & string }>>;
  /**
   * Where deleted records go: `DELETE /:id` moves a record there, `GET /trash` lists them,
   * `POST /:id/restore` brings one back and `DELETE /trash/:id` deletes it for good (and runs
   * `beforeDelete`). Without it, `DELETE /:id` deletes for good.
   */
  readonly trash?: (store: Store) => Map<number, T>;
}

/**
 * Standard REST routes: list (paginated, also at `/list`), `all` (plain array), `meta`, retrieve,
 * create (201 + `x-content-id`), full update (PUT), partial update (PATCH), delete (204).
 *
 * A record's responses carry an `ETag`. An update sent with `If-Match` is refused with 412 when
 * the record changed since that version was read: someone else saved it first.
 */
export function crudRoutes<T extends Timestamped>(resource: CrudResource<T>): Hono<AppEnv> {
  const find = (store: Store, rawId: string): T => findById(resource.table(store), rawId);
  const imageFields = Object.keys(resource.images ?? {});

  const write = async (
    store: Store,
    request: Request,
    mode: "create" | "replace" | "patch",
    existing?: T,
  ): Promise<T> => {
    if (existing) checkVersion(request, existing);
    const { input, files, multipart } = await readBody(request, imageFields);
    if (multipart) {
      // A form cannot send null: an empty text field is null where null is allowed.
      const fields = input as Record<string, unknown>;
      for (const [name, field] of Object.entries(resource.spec)) {
        if (field.nullable && fields[name] === "") fields[name] = null;
      }
    }
    const { value, errors } = validateObject(input, resource.spec, {
      partial: mode === "patch",
    });
    const merged = { ...existing, ...value };
    errors.push(...(resource.check?.(store, merged, existing) ?? []));
    for (const [field, file] of Object.entries(files)) errors.push(...checkImage(file, field));
    if (errors.length > 0) throw validationError(errors);

    const at = store.timestamp();
    const item = {
      ...(existing ? undefined : resource.serverDefaults?.()),
      ...merged,
      id: existing?.id ?? store.nextId(resource.sequence),
      created_at: existing?.created_at ?? at,
      updated_at: at,
    } as T;
    for (const [field, file] of Object.entries(files)) {
      const image = resource.images?.[field];
      if (image) {
        (item as Record<string, unknown>)[image.urlField] = await saveImage(
          store,
          image.folder,
          item.id,
          file,
        );
      }
    }
    resource.table(store).set(item.id, item);
    return item;
  };

  /** A record and its version, as every single-record response sends them. */
  const one = (item: T, status: 200 | 201 = 200, headers: Record<string, string> = {}) =>
    Response.json({ data: item }, { status, headers: { etag: etagOf(item), ...headers } });

  const routes = new Hono<AppEnv>()
    .on("GET", ["/", "/list"], (c) =>
      c.json(paginate(c, resource.table(c.var.store).values(), resource.list)),
    )
    .get("/all", (c) => c.json([...resource.table(c.var.store).values()]))
    .get("/meta", (c) => c.json(listMeta(resource.list)))
    .get("/:id{[0-9]+}", (c) => one(find(c.var.store, c.req.param("id"))))
    .post("/", async (c) => {
      const item = await write(c.var.store, c.req.raw, "create");
      return one(item, 201, { "x-content-id": String(item.id) });
    })
    .put("/:id{[0-9]+}", async (c) => {
      const existing = find(c.var.store, c.req.param("id"));
      return one(await write(c.var.store, c.req.raw, "replace", existing));
    })
    .patch("/:id{[0-9]+}", async (c) => {
      const existing = find(c.var.store, c.req.param("id"));
      return one(await write(c.var.store, c.req.raw, "patch", existing));
    });

  const trash = resource.trash;
  if (!trash) {
    return routes.delete("/:id{[0-9]+}", (c) => {
      const item = find(c.var.store, c.req.param("id"));
      resource.beforeDelete?.(c.var.store, item);
      resource.table(c.var.store).delete(item.id);
      return c.body(null, 204);
    });
  }
  return routes
    .delete("/:id{[0-9]+}", (c) => {
      const store = c.var.store;
      const item = find(store, c.req.param("id"));
      resource.table(store).delete(item.id);
      trash(store).set(item.id, { ...item, updated_at: store.timestamp() });
      return c.body(null, 204);
    })
    .on("GET", ["/trash", "/trash/list"], (c) =>
      c.json(paginate(c, trash(c.var.store).values(), resource.list)),
    )
    .post("/:id{[0-9]+}/restore", (c) => {
      const store = c.var.store;
      const item = findById(trash(store), c.req.param("id"));
      // What made it unique may be taken by now.
      const errors = resource.check?.(store, { ...item } as Record<string, unknown>, item) ?? [];
      if (errors.length > 0) {
        throw new ApiError(
          409,
          `Cannot restore this ${resource.name}: ${errors.map((e) => e.message).join(" ")}`,
          "conflict",
        );
      }
      trash(store).delete(item.id);
      const restored = { ...item, updated_at: store.timestamp() };
      resource.table(store).set(item.id, restored);
      return one(restored);
    })
    .delete("/trash/:id{[0-9]+}", (c) => {
      const store = c.var.store;
      const item = findById(trash(store), c.req.param("id"));
      resource.beforeDelete?.(store, item);
      trash(store).delete(item.id);
      return c.body(null, 204);
    });
}

/** A weak validator of a record's content: it changes whenever the record does. */
export function etagOf(item: object): string {
  // FNV-1a over the JSON: short, stable, good enough to tell versions apart.
  let hash = 0x811c9dc5;
  for (const char of JSON.stringify(item)) {
    hash ^= char.charCodeAt(0);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `W/"${hash.toString(16)}"`;
}

/** 412 when the request's `If-Match` names a version that is no longer current. */
function checkVersion(request: Request, existing: object): void {
  const expected = request.headers.get("if-match");
  if (!expected || expected === "*") return;
  const current = etagOf(existing);
  const strip = (tag: string) => tag.trim().replace(/^W\//, "");
  if (!expected.split(",").some((tag) => strip(tag) === strip(current))) {
    throw new ApiError(
      412,
      "This record was changed by someone else since you loaded it.",
      "precondition_failed",
    );
  }
}

/** Looks up a record by a raw path id, throwing 404 when absent. */
export function findById<T>(table: Map<number, T>, rawId: string | undefined): T {
  const id = Number(rawId);
  const item = Number.isInteger(id) ? table.get(id) : undefined;
  if (!item) throw notFound();
  return item;
}
