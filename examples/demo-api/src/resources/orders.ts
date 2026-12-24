import { Hono } from "hono";
import { readJson } from "../auth.ts";
import type { AppEnv } from "../context.ts";
import { conflict, type FieldError, validationError } from "../errors.ts";
import { type ListConfig, listMeta, paginate } from "../list.ts";
import {
  type Address,
  ORDER_STATUSES,
  type Order,
  type OrderItem,
  type OrderNote,
  type Store,
} from "../store.ts";
import { validateObject } from "../validate.ts";
import { findById } from "./crud.ts";

const listConfig: ListConfig<Order> = {
  search: [],
  ordering: ["id", "total", "created_at"],
  filters: {
    status: { type: "string", choices: ORDER_STATUSES },
    customer_id: { type: "integer" },
  },
  defaultOrdering: "id",
  dateRange: "created_at",
};

/**
 * Orders show the non-CRUD shapes real APIs have: nested line items with
 * per-item errors, server-computed fields (unit price, total), and state
 * transitions (`pay`, `cancel`, `refund`) with business-rule conflicts.
 */
export const orders = new Hono<AppEnv>()
  .on("GET", ["/", "/list"], (c) => c.json(paginate(c, c.var.store.orders.values(), listConfig)))
  .get("/meta", (c) => c.json(listMeta(listConfig)))
  .get("/:id{[0-9]+}", (c) => c.json({ data: findById(c.var.store.orders, c.req.param("id")) }))
  .post("/", async (c) => {
    const store = c.var.store;
    const body = await readJson(c.req.raw);
    const errors: FieldError[] = [];
    const address = parseAddress(body, errors);
    const customerId = parseCustomer(store, body, errors);
    const items = parseItems(store, body, errors);
    if (errors.length > 0) throw validationError(errors);
    const at = store.timestamp();
    const order: Order = {
      id: store.nextId("orders"),
      customer_id: customerId,
      items,
      shipping_address: address,
      status: "pending",
      total: totalOf(items),
      placed_from: "staff",
      created_by: c.var.user.id,
      created_at: at,
      updated_at: at,
    };
    store.orders.set(order.id, order);
    return c.json({ data: order }, 201, { "x-content-id": String(order.id) });
  })
  .post("/:id{[0-9]+}/pay", (c) => {
    const store = c.var.store;
    const order = findById(store.orders, c.req.param("id"));
    requireStatus(order, "pending", "paid");
    for (const item of order.items) {
      const product = store.products.get(item.product_id);
      if (!product || product.stock < item.quantity) {
        throw conflict(
          `Insufficient stock for product ${item.product_id}: requested ${item.quantity}, available ${product?.stock ?? 0}.`,
          "insufficient_stock",
        );
      }
    }
    for (const item of order.items) {
      const product = store.products.get(item.product_id);
      if (product) product.stock -= item.quantity;
    }
    return c.json({ data: setStatus(store, order, "paid") });
  })
  .post("/:id{[0-9]+}/cancel", (c) => {
    const order = findById(c.var.store.orders, c.req.param("id"));
    requireStatus(order, "pending", "cancelled");
    return c.json({ data: setStatus(c.var.store, order, "cancelled") });
  })
  .post("/:id{[0-9]+}/refund", (c) => {
    const store = c.var.store;
    const order = findById(store.orders, c.req.param("id"));
    requireStatus(order, "paid", "refunded");
    for (const item of order.items) {
      const product = store.products.get(item.product_id);
      if (product) product.stock += item.quantity;
    }
    return c.json({ data: setStatus(store, order, "refunded") });
  })
  .delete("/:id{[0-9]+}", (c) => {
    const order = findById(c.var.store.orders, c.req.param("id"));
    if (order.status === "paid") {
      throw conflict("Paid orders cannot be deleted; refund them instead.", "protected");
    }
    c.var.store.orders.delete(order.id);
    for (const note of [...c.var.store.orderNotes.values()]) {
      if (note.order_id === order.id) c.var.store.orderNotes.delete(note.id);
    }
    return c.body(null, 204);
  })
  // Notes: a nested resource, `/orders/:orderId/notes`.
  .on("GET", ["/:orderId{[0-9]+}/notes", "/:orderId{[0-9]+}/notes/list"], (c) => {
    const order = findById(c.var.store.orders, c.req.param("orderId"));
    return c.json({ data: notesOf(c.var.store, order.id) });
  })
  .get("/:orderId{[0-9]+}/notes/:id{[0-9]+}", (c) =>
    c.json({ data: findNote(c.var.store, c.req.param("orderId"), c.req.param("id")) }),
  )
  .post("/:orderId{[0-9]+}/notes", async (c) => {
    const store = c.var.store;
    const order = findById(store.orders, c.req.param("orderId"));
    const text = readNote(await readJson(c.req.raw), false);
    const at = store.timestamp();
    const note: OrderNote = {
      id: store.nextId("order_notes"),
      order_id: order.id,
      text: text as string,
      created_at: at,
      updated_at: at,
    };
    store.orderNotes.set(note.id, note);
    return c.json({ data: note }, 201, { "x-content-id": String(note.id) });
  })
  .on(["PUT", "PATCH"], "/:orderId{[0-9]+}/notes/:id{[0-9]+}", async (c) => {
    const store = c.var.store;
    const note = findNote(store, c.req.param("orderId"), c.req.param("id"));
    const text = readNote(await readJson(c.req.raw), c.req.method === "PATCH");
    if (text !== undefined) note.text = text;
    note.updated_at = store.timestamp();
    return c.json({ data: note });
  })
  .delete("/:orderId{[0-9]+}/notes/:id{[0-9]+}", (c) => {
    const note = findNote(c.var.store, c.req.param("orderId"), c.req.param("id"));
    c.var.store.orderNotes.delete(note.id);
    return c.body(null, 204);
  });

function notesOf(store: Store, orderId: number): OrderNote[] {
  return [...store.orderNotes.values()].filter((note) => note.order_id === orderId);
}

/** A note of that order; a note of another order is a 404, like a missing one. */
function findNote(store: Store, rawOrderId: string, rawId: string): OrderNote {
  const order = findById(store.orders, rawOrderId);
  const note = findById(store.orderNotes, rawId);
  if (note.order_id !== order.id) return findById(new Map<number, OrderNote>(), rawId);
  return note;
}

function readNote(body: unknown, partial: boolean): string | undefined {
  const { value, errors } = validateObject(
    body,
    { text: { type: "string", required: true, maxLength: 500 } },
    { partial },
  );
  if (errors.length > 0) throw validationError(errors);
  return value.text as string | undefined;
}

/** The optional `customer_id`: null, or a customer that exists. */
function parseCustomer(store: Store, body: unknown, errors: FieldError[]): number | null {
  const raw = (body as { customer_id?: unknown } | null)?.customer_id;
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== "number" || !Number.isInteger(raw)) {
    errors.push({
      path: ["customer_id"],
      code: "incorrect_type",
      message: "Incorrect type. Expected pk value.",
    });
    return null;
  }
  if (!store.customers.has(raw)) {
    errors.push({
      path: ["customer_id"],
      code: "does_not_exist",
      message: `Invalid pk "${raw}" - object does not exist.`,
    });
    return null;
  }
  return raw;
}

export const COUNTRIES = ["IQ", "DE", "US"] as const;

/**
 * The optional `shipping_address`: a nested object whose errors carry their full path,
 * `shipping_address.postal_code`, the way DRF reports a nested serializer.
 */
export function parseAddress(body: unknown, errors: FieldError[]): Address | null {
  const raw = (body as { shipping_address?: unknown } | null)?.shipping_address;
  if (raw === undefined || raw === null) return null;
  const { value, errors: found } = validateObject(
    raw,
    {
      line1: { type: "string", required: true, minLength: 1, maxLength: 200 },
      city: { type: "string", required: true, minLength: 1, maxLength: 100 },
      postal_code: {
        type: "string",
        required: true,
        pattern: { regex: /^[0-9]{5}$/, message: "Enter a 5-digit postal code." },
      },
      country: { type: "string", required: true, choices: COUNTRIES },
    },
    { basePath: ["shipping_address"] },
  );
  errors.push(...found);
  return found.length > 0 ? null : (value as unknown as Address);
}

/** The order's line items; their errors are added to `errors`, the request's other errors. */
export function parseItems(store: Store, body: unknown, found: FieldError[]): OrderItem[] {
  const raw = (body as { items?: unknown } | null)?.items;
  if (raw === undefined) {
    throw validationError([
      ...found,
      { path: ["items"], code: "required", message: "This field is required." },
    ]);
  }
  if (!Array.isArray(raw)) {
    throw validationError([
      ...found,
      {
        path: ["items"],
        code: "not_a_list",
        message: `Expected a list of items but got type "${typeof raw}".`,
      },
    ]);
  }
  if (raw.length === 0) {
    throw validationError([
      ...found,
      { path: ["items"], code: "empty", message: "This list may not be empty." },
    ]);
  }

  const errors: FieldError[] = [];
  const items: OrderItem[] = [];
  raw.forEach((entry, index) => {
    const { value, errors: itemErrors } = validateObject(
      entry,
      {
        product_id: { type: "integer", required: true },
        quantity: { type: "integer", required: true, min: 1 },
      },
      { basePath: ["items", index] },
    );
    errors.push(...itemErrors);
    if (itemErrors.length > 0) return;

    const product = store.products.get(value.product_id as number);
    if (!product) {
      errors.push({
        path: ["items", index, "product_id"],
        code: "does_not_exist",
        message: `Invalid pk "${value.product_id}" - object does not exist.`,
      });
      return;
    }
    if (product.status !== "published") {
      errors.push({
        path: ["items", index, "product_id"],
        code: "invalid",
        message: `Product ${product.id} is ${product.status} and cannot be ordered.`,
      });
      return;
    }
    items.push({
      product_id: product.id,
      quantity: value.quantity as number,
      // The product's discount, if any, is taken off its price.
      unit_price: round2((product.price * (100 - product.discount_percent)) / 100),
    });
  });

  found.push(...errors);
  return items;
}

export function requireStatus(order: Order, from: Order["status"], to: Order["status"]): void {
  if (order.status !== from) {
    throw conflict(
      `Cannot move a ${order.status} order to ${to}; it must be ${from}.`,
      "invalid_state",
    );
  }
}

export function setStatus(store: Store, order: Order, status: Order["status"]): Order {
  order.status = status;
  order.updated_at = store.timestamp();
  return order;
}

export function totalOf(items: readonly OrderItem[]): number {
  return round2(items.reduce((sum, item) => sum + item.unit_price * item.quantity, 0));
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}
