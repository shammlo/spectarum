import { Hono } from "hono";
import { readJson } from "../auth.ts";
import type { AppEnv } from "../context.ts";
import { notFound, validationError } from "../errors.ts";
import type { PriceRow, Store } from "../store.ts";
import { validateObject } from "../validate.ts";

/**
 * The price list: a row for every product, kept by the API. There is no create and no delete:
 * a row appears with its product and goes with it, so testing an update means creating a
 * product first. Rows have ids of their own; `product_id` says whose price it is.
 */
export const priceList = new Hono<AppEnv>()
  .on("GET", ["/", "/list"], (c) => c.json(rows(c.var.store).map((row) => shown(c.var.store, row))))
  .get("/:id{[0-9]+}", (c) =>
    c.json({ data: shown(c.var.store, find(c.var.store, c.req.param("id"))) }),
  )
  .put("/:id{[0-9]+}", async (c) => {
    const store = c.var.store;
    const row = find(store, c.req.param("id"));
    const { value, errors } = validateObject(await readJson(c.req.raw), {
      price: { type: "number", required: true, min: 0 },
    });
    if (errors.length > 0) throw validationError(errors);
    row.price = value.price as number;
    row.updated_at = store.timestamp();
    return c.json({ data: shown(store, row) });
  });

/** Every product's row, made the first time it is asked for. */
function rows(store: Store): PriceRow[] {
  for (const product of store.products.values()) {
    if (!store.priceRows.has(product.id)) {
      store.priceRows.set(product.id, {
        id: store.nextId("price_list"),
        product_id: product.id,
        price: product.price,
        updated_at: store.timestamp(),
      });
    }
  }
  for (const productId of [...store.priceRows.keys()]) {
    if (!store.products.has(productId)) store.priceRows.delete(productId);
  }
  return [...store.priceRows.values()];
}

function find(store: Store, rawId: string | undefined): PriceRow {
  const row = rows(store).find((r) => r.id === Number(rawId));
  if (!row) throw notFound();
  return row;
}

/** A row as the API answers it, with its product's name. */
function shown(store: Store, row: PriceRow) {
  return { ...row, product_name: store.products.get(row.product_id)?.name ?? "" };
}
