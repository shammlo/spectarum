import { type Context, Hono, type MiddlewareHandler } from "hono";
import { bearer, checkLock, failedLogin, readJson } from "../auth.ts";
import type { AppEnv } from "../context.ts";
import { ApiError, type FieldError, notFound, unauthorized, validationError } from "../errors.ts";
import { type ListConfig, paginate } from "../list.ts";
import { type Customer, ORDER_STATUSES, type Order, type Product, type Store } from "../store.ts";
import { validateObject } from "../validate.ts";
import { findById } from "./crud.ts";
import { CUSTOMER_EMAIL } from "./customers.ts";
import { parseAddress, parseItems, requireStatus, setStatus, totalOf } from "./orders.ts";

/** The oldest major version of the shop's app that is still served. */
export const OLDEST_APP = 2;
const APP = /^SpectarumStore-App\/(\d+)/;

/** What a customer sees of a product: the price they pay, and whether it is in stock. */
interface CatalogItem {
  id: number;
  name: string;
  description: string | null;
  price: number;
  category_id: number;
  category: string;
  in_stock: boolean;
}

const CATALOG: ListConfig<CatalogItem> = {
  search: ["name", "description"],
  ordering: ["id", "name", "price"],
  filters: { category_id: { type: "integer" } },
  defaultOrdering: "name",
};

const ORDERS: ListConfig<Order> = {
  search: [],
  ordering: ["id", "total", "created_at"],
  filters: { status: { type: "string", choices: ORDER_STATUSES } },
  defaultOrdering: "-id",
};

const catalogItem = (store: Store, product: Product): CatalogItem => ({
  id: product.id,
  name: product.name,
  description: product.description,
  price: Math.round(product.price * (100 - product.discount_percent)) / 100,
  category_id: product.category_id,
  category: store.categories.get(product.category_id)?.name ?? "",
  in_stock: product.stock > 0,
});

const onSale = (store: Store) =>
  [...store.products.values()]
    .filter((product) => product.status === "published")
    .map((product) => catalogItem(store, product));

const profile = ({ id, name, email, phone, city, created_at }: Customer) => ({
  id,
  name,
  email,
  phone,
  city,
  created_at,
});

/** An order as its customer sees it: with its products' names, without who in the staff made it. */
const shown = (store: Store, order: Order) => ({
  id: order.id,
  status: order.status,
  total: order.total,
  items: order.items.map((item) => ({
    ...item,
    product_name: (
      store.products.get(item.product_id) ?? store.trashedProducts.get(item.product_id)
    )?.name,
  })),
  shipping_address: order.shipping_address,
  created_at: order.created_at,
});

/** Your own order: someone else's is a 404, as if it did not exist. */
function ownOrder(c: Context<AppEnv>): Order {
  const order = findById(c.var.store.orders, c.req.param("id"));
  if (order.customer_id !== c.var.customer.id) throw notFound();
  return order;
}

/**
 * The shop's app says which version it is in its user agent, `SpectarumStore-App/2.0`. One too old
 * for this API is told to update; anything else, such as a browser, is served.
 */
function requireCurrentApp(): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const version = APP.exec(c.req.header("user-agent") ?? "")?.[1];
    if (version !== undefined && Number(version) < OLDEST_APP) {
      throw new ApiError(426, "Update the app to keep shopping.", "update_required");
    }
    await next();
  };
}

/** A customer's token: a staff member's opens nothing here, nor this one the admin API. */
function requireCustomer(): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const token = bearer(c);
    const session = c.var.store.customerSessions.get(token);
    const customer = session && c.var.store.customers.get(session.customerId);
    if (!session || !customer) throw unauthorized("Invalid token.", "token_invalid");
    if (session.expiresAt <= c.var.options.now()) {
      c.var.store.customerSessions.delete(token);
      throw unauthorized("Token has expired.", "token_expired");
    }
    c.set("customer", customer);
    await next();
  };
}

const NAME = { type: "string", required: true, minLength: 1, maxLength: 100 } as const;
const EMAIL = {
  type: "string",
  required: true,
  maxLength: 254,
  pattern: { regex: CUSTOMER_EMAIL, message: "Enter a valid email address." },
} as const;

/**
 * The shop's own API, `/api/customer/v1`: what its mobile app uses. Customers sign up and in here,
 * apart from the staff, see what is on sale, and order it. Each sees their own orders alone.
 */
export const shop = new Hono<AppEnv>()
  .use("*", requireCurrentApp())
  .post("/auth/sign-up", async (c) => {
    const store = c.var.store;
    const { value, errors } = validateObject(await readJson(c.req.raw), {
      name: NAME,
      email: EMAIL,
      password: { type: "string", required: true, minLength: 8, maxLength: 128 },
    });
    const email = String(value.email ?? "").toLowerCase();
    if ([...store.customers.values()].some((other) => other.email.toLowerCase() === email)) {
      errors.push(TAKEN);
    }
    if (errors.length > 0) throw validationError(errors);
    const at = store.timestamp();
    const customer: Customer = {
      id: store.nextId("customers"),
      name: value.name as string,
      email: value.email as string,
      phone: null,
      city: null,
      created_at: at,
      updated_at: at,
    };
    store.customers.set(customer.id, customer);
    store.customerPasswords.set(customer.id, value.password as string);
    return c.json({ data: profile(customer) }, 201);
  })
  .post("/auth/login", async (c) => {
    const { value, errors } = validateObject(await readJson(c.req.raw), {
      email: { type: "string", required: true },
      password: { type: "string", required: true },
    });
    if (errors.length > 0) throw validationError(errors);
    const store = c.var.store;
    const email = String(value.email).toLowerCase();
    const key = `customer:${email}`;
    checkLock(store, key);
    const customer = [...store.customers.values()].find((one) => one.email.toLowerCase() === email);
    if (!customer || store.customerPasswords.get(customer.id) !== value.password) {
      throw failedLogin(store, key);
    }
    store.loginFailures.delete(key);
    const token = crypto.randomUUID().replaceAll("-", "");
    const ttl = c.var.options.tokenTtlSeconds;
    store.customerSessions.set(token, {
      customerId: customer.id,
      expiresAt: c.var.options.now() + ttl * 1000,
    });
    return c.json({ access_token: token, token_type: "Bearer", expires_in: ttl });
  })
  // What is on sale is for anyone to see.
  .get("/products", (c) => c.json(paginate(c, onSale(c.var.store), CATALOG)))
  .get("/products/:id{[0-9]+}", (c) => {
    const product = findById(c.var.store.products, c.req.param("id"));
    if (product.status !== "published") throw notFound();
    return c.json({ data: catalogItem(c.var.store, product) });
  })
  .use("/me", requireCustomer())
  .get("/me", (c) => c.json({ data: profile(c.var.customer) }))
  .patch("/me", async (c) => {
    const { value, errors } = validateObject(
      await readJson(c.req.raw),
      {
        name: NAME,
        phone: { type: "string", nullable: true, maxLength: 30 },
        city: { type: "string", nullable: true, maxLength: 100 },
      },
      { partial: true },
    );
    if (errors.length > 0) throw validationError(errors);
    Object.assign(c.var.customer, value, { updated_at: c.var.store.timestamp() });
    return c.json({ data: profile(c.var.customer) });
  })
  .use("/orders/*", requireCustomer())
  .get("/orders", (c) => {
    const { store, customer } = c.var;
    const mine = [...store.orders.values()].filter((order) => order.customer_id === customer.id);
    const { data, meta } = paginate(c, mine, ORDERS);
    return c.json({ data: data.map((order) => shown(store, order)), meta });
  })
  .get("/orders/:id{[0-9]+}", (c) => c.json({ data: shown(c.var.store, ownOrder(c)) }))
  .post("/orders", async (c) => {
    const { store, customer } = c.var;
    const body = await readJson(c.req.raw);
    const errors: FieldError[] = [];
    const address = parseAddress(body, errors);
    const items = parseItems(store, body, errors);
    if (errors.length > 0) throw validationError(errors);
    const at = store.timestamp();
    const order: Order = {
      id: store.nextId("orders"),
      customer_id: customer.id,
      items,
      shipping_address: address,
      status: "pending",
      total: totalOf(items),
      placed_from: APP.test(c.req.header("user-agent") ?? "") ? "app" : "web",
      created_by: null,
      created_at: at,
      updated_at: at,
    };
    store.orders.set(order.id, order);
    return c.json({ data: shown(store, order) }, 201);
  })
  .post("/orders/:id{[0-9]+}/cancel", (c) => {
    const order = ownOrder(c);
    requireStatus(order, "pending", "cancelled");
    return c.json({ data: shown(c.var.store, setStatus(c.var.store, order, "cancelled")) });
  });

const TAKEN: FieldError = {
  path: ["email"],
  code: "unique",
  message: "An account with this email already exists.",
};
