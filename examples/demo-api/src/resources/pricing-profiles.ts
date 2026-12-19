import { Hono } from "hono";
import { readJson } from "../auth.ts";
import type { AppEnv } from "../context.ts";
import { notFound, validationError } from "../errors.ts";
import type { PricingDetail, PricingProfile, Store } from "../store.ts";
import { validateObject } from "../validate.ts";

/**
 * Pricing profiles (retail, wholesale), each with its own price for every product under
 * `/pricing-profiles/:profileId/details`. The details have no create and no delete: a row
 * appears with its profile or product and goes with either, so its table, retrieve and update
 * all need a profile first.
 */
export const pricingProfiles = new Hono<AppEnv>()
  .on("GET", ["/", "/list"], (c) => c.json([...c.var.store.pricingProfiles.values()]))
  .get("/:id{[0-9]+}", (c) => c.json({ data: profile(c.var.store, c.req.param("id")) }))
  .post("/", async (c) => {
    const store = c.var.store;
    const { value, errors } = validateObject(await readJson(c.req.raw), {
      name: { type: "string", required: true, minLength: 1, maxLength: 80 },
    });
    if (errors.length > 0) throw validationError(errors);
    const at = store.timestamp();
    const made: PricingProfile = {
      id: store.nextId("pricing_profiles"),
      name: value.name as string,
      created_at: at,
      updated_at: at,
    };
    store.pricingProfiles.set(made.id, made);
    return c.json({ data: made }, 201, { "x-content-id": String(made.id) });
  })
  .delete("/:id{[0-9]+}", (c) => {
    const store = c.var.store;
    const found = profile(store, c.req.param("id"));
    store.pricingProfiles.delete(found.id);
    for (const [key, row] of store.pricingDetails) {
      if (row.profile_id === found.id) store.pricingDetails.delete(key);
    }
    return c.body(null, 204);
  })
  // Details: one row per product, for the profile in the path.
  .on("GET", ["/:profileId{[0-9]+}/details", "/:profileId{[0-9]+}/details/list"], (c) => {
    const store = c.var.store;
    const owner = profile(store, c.req.param("profileId"));
    return c.json(details(store, owner.id).map((row) => shown(store, row)));
  })
  .get("/:profileId{[0-9]+}/details/:id{[0-9]+}", (c) => {
    const store = c.var.store;
    const owner = profile(store, c.req.param("profileId"));
    return c.json({ data: shown(store, detail(store, owner.id, c.req.param("id"))) });
  })
  .put("/:profileId{[0-9]+}/details/:id{[0-9]+}", async (c) => {
    const store = c.var.store;
    const owner = profile(store, c.req.param("profileId"));
    const row = detail(store, owner.id, c.req.param("id"));
    const { value, errors } = validateObject(await readJson(c.req.raw), {
      price: { type: "number", required: true, min: 0 },
    });
    if (errors.length > 0) throw validationError(errors);
    row.price = value.price as number;
    row.updated_at = store.timestamp();
    return c.json({ data: shown(store, row) });
  });

function profile(store: Store, rawId: string | undefined): PricingProfile {
  const found = store.pricingProfiles.get(Number(rawId));
  if (!found) throw notFound();
  return found;
}

/** The profile's row for every product, made the first time it is asked for. */
function details(store: Store, profileId: number): PricingDetail[] {
  for (const product of store.products.values()) {
    const key = `${profileId}:${product.id}`;
    if (!store.pricingDetails.has(key)) {
      store.pricingDetails.set(key, {
        id: store.nextId("pricing_details"),
        profile_id: profileId,
        product_id: product.id,
        price: product.price,
        updated_at: store.timestamp(),
      });
    }
  }
  for (const [key, row] of store.pricingDetails) {
    if (!store.products.has(row.product_id)) store.pricingDetails.delete(key);
  }
  return [...store.pricingDetails.values()].filter((row) => row.profile_id === profileId);
}

function detail(store: Store, profileId: number, rawId: string | undefined): PricingDetail {
  const row = details(store, profileId).find((r) => r.id === Number(rawId));
  if (!row) throw notFound();
  return row;
}

/** A row as the API answers it, with its product's name. */
function shown(store: Store, row: PricingDetail) {
  return { ...row, product_name: store.products.get(row.product_id)?.name ?? "" };
}
