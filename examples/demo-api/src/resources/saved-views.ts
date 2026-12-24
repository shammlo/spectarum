import { type Context, Hono } from "hono";
import { readJson } from "../auth.ts";
import type { AppEnv } from "../context.ts";
import { type FieldError, notFound, validationError } from "../errors.ts";
import { type ListConfig, paginate } from "../list.ts";
import type { SavedView } from "../store.ts";
import { type ObjectSpec, validateObject } from "../validate.ts";
import { findById } from "./crud.ts";

const SPEC: ObjectSpec = {
  name: { type: "string", required: true, minLength: 1, maxLength: 60 },
  section: { type: "string", required: true, choices: ["products", "orders", "customers"] },
  query: { type: "string", maxLength: 500, default: "" },
};

const LIST: ListConfig<SavedView> = {
  search: ["name"],
  ordering: ["id", "name"],
  filters: { section: { type: "string", choices: ["products", "orders", "customers"] } },
  defaultOrdering: "id",
};

const mine = (c: Context<AppEnv>) =>
  [...c.var.store.savedViews.values()].filter((view) => view.owner_id === c.var.user.id);

/** Your own view: someone else's is a 404, as if it did not exist, whatever your role. */
function ownView(c: Context<AppEnv>): SavedView {
  const view = findById(c.var.store.savedViews, c.req.param("id"));
  if (view.owner_id !== c.var.user.id) throw notFound();
  return view;
}

/** Without its owner: everyone who can read it is its owner. */
const shown = ({ owner_id: _owner, ...view }: SavedView) => view;

async function write(c: Context<AppEnv>, existing?: SavedView, partial = false) {
  const { value, errors } = validateObject(await readJson(c.req.raw), SPEC, { partial });
  const merged = { ...existing, ...value } as SavedView;
  const taken = mine(c).some((view) => view.id !== existing?.id && view.name === merged.name);
  if (taken) errors.push(TAKEN);
  if (errors.length > 0) throw validationError(errors);
  const store = c.var.store;
  const at = store.timestamp();
  const view: SavedView = {
    ...merged,
    id: existing?.id ?? store.nextId("saved_views"),
    owner_id: c.var.user.id,
    pinned: existing?.pinned ?? false,
    created_at: existing?.created_at ?? at,
    updated_at: at,
  };
  store.savedViews.set(view.id, view);
  return shown(view);
}
const TAKEN: FieldError = {
  path: ["name"],
  code: "unique",
  message: "saved view with this name already exists.",
};

/**
 * A user's saved views: a section's filters under a name. Private to whoever made them, so they need
 * no permission; `POST /:id/pin` pins one to the top.
 */
export const savedViews = new Hono<AppEnv>()
  .get("/", (c) => {
    const { data, meta } = paginate(c, mine(c), LIST);
    return c.json({ data: data.map(shown), meta });
  })
  .get("/:id{[0-9]+}", (c) => c.json({ data: shown(ownView(c)) }))
  .post("/", async (c) => {
    const view = await write(c);
    return c.json({ data: view }, 201, { "x-content-id": String(view.id) });
  })
  .put("/:id{[0-9]+}", async (c) => c.json({ data: await write(c, ownView(c)) }))
  .patch("/:id{[0-9]+}", async (c) => c.json({ data: await write(c, ownView(c), true) }))
  .post("/:id{[0-9]+}/pin", (c) => {
    const view = ownView(c);
    view.pinned = true;
    view.updated_at = c.var.store.timestamp();
    return c.json({ data: shown(view) });
  })
  .delete("/:id{[0-9]+}", (c) => {
    c.var.store.savedViews.delete(ownView(c).id);
    return c.body(null, 204);
  });
