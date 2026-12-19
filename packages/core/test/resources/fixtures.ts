import { createApp } from "@spectarum-examples/demo-api";
import { DEMO_USERS } from "@spectarum-examples/demo-api/credentials";
import { z } from "zod";
import {
  auth,
  defineAction,
  defineConfig,
  defineResource,
  env,
  errorAdapters,
  fetchTransport,
  type ResolvedConfig,
  resolveConfig,
  type Transport,
} from "../../src/index.js";

export const Category = z.object({
  id: z.number(),
  name: z.string(),
  imageUrl: z.string().nullable(),
});
export const CategoryCreate = z.object({
  name: z.string(),
  imageUrl: z.string().nullable().optional(),
});

export const Product = z.object({
  id: z.number(),
  name: z.string(),
  sku: z.string(),
  price: z.number(),
  stock: z.number().int(),
  status: z.enum(["draft", "published", "archived"]),
  categoryId: z.number(),
});
export const ProductCreate = Product.omit({ id: true, status: true, stock: true }).extend({
  stock: z.number().int().optional(),
});

export const Order = z.object({
  id: z.number(),
  status: z.string(),
  total: z.number(),
  items: z.array(z.object({ productId: z.number(), quantity: z.number(), unitPrice: z.number() })),
});

export const categories = defineResource({
  platform: "admin",
  path: "/categories",
  list: true,
  retrieve: { response: Category },
  create: { body: CategoryCreate },
  update: true,
  patch: true,
  delete: true,
});

export const products = defineResource({
  platform: "admin",
  path: "/products",
  list: true,
  retrieve: { response: Product },
  create: { body: ProductCreate },
  update: true,
  patch: true,
  delete: true,
});

export const publish = defineAction(products, "publish", {
  endpoint: "POST /:id/publish",
  response: Product,
});
export const archive = defineAction(products, "archive", {
  endpoint: "POST /:id/archive",
  response: Product,
});

export const orders = defineResource({
  platform: "admin",
  path: "/orders",
  list: true,
  retrieve: { response: Order },
  create: {
    body: z.object({ items: z.array(z.object({ productId: z.number(), quantity: z.number() })) }),
  },
  delete: true,
});

export const pay = defineAction(orders, "pay", { endpoint: "POST /:id/pay" });
export const cancel = defineAction(orders, "cancel", { endpoint: "POST /:id/cancel" });

export const config = defineConfig({
  platforms: {
    admin: {
      baseUrl: "http://store.test",
      prefix: "/api/v1",
      auth: auth.login({
        path: "/auth/login",
        credentials: { email: env("ADMIN_EMAIL"), password: env.secret("ADMIN_PASSWORD") },
      }),
      errors: errorAdapters.drf,
      response: { unwrap: "data", keys: "camel" },
      requestKeys: "snake",
    },
  },
});

export function demo(): { config: ResolvedConfig<"admin">; transport: Transport } {
  const app = createApp();
  return {
    config: resolveConfig(config, {
      env: { ADMIN_EMAIL: DEMO_USERS.admin.email, ADMIN_PASSWORD: DEMO_USERS.admin.password },
    }),
    transport: fetchTransport({ fetch: (request) => Promise.resolve(app.fetch(request)) }),
  };
}
