import { Hono } from "hono";
import { auth, requireAuth, requirePermissions } from "./auth.ts";
import type { AppEnv, DemoApiOptions, ResolvedOptions } from "./context.ts";
import { ApiError, renderError, unauthorized } from "./errors.ts";
import { permissions, roles, users } from "./resources/access.ts";
import { activity, recordActivity } from "./resources/activity.ts";
import { categories } from "./resources/categories.ts";
import { customers } from "./resources/customers.ts";
import { jobs } from "./resources/jobs.ts";
import { media } from "./resources/media.ts";
import { orders } from "./resources/orders.ts";
import { priceList } from "./resources/price-list.ts";
import { pricingProfiles } from "./resources/pricing-profiles.ts";
import { products } from "./resources/products.ts";
import { savedViews } from "./resources/saved-views.ts";
import { shop } from "./resources/shop.ts";
import { staff } from "./resources/staff.ts";
import { DEMO_PARTNER_KEY, Store } from "./store.ts";

export type { DemoApiOptions } from "./context.ts";
export type { ErrorFormat } from "./errors.ts";
export { DEMO_CUSTOMERS, DEMO_PARTNER_KEY, DEMO_USERS } from "./store.ts";

/**
 * Spectarum Store demo API.
 *
 *   POST /api/v1/auth/login                   → { access_token, token_type, expires_in }
 *                        5 wrong passwords in a row lock the email for 30 s: 429 + Retry-After
 *   POST /api/v1/auth/password-reset { email } → 202, a link in the outbox if the account exists
 *   POST /api/v1/auth/password-reset/confirm { token, password }
 *   GET  /api/v1/auth/me · PATCH /api/v1/auth/me { name, email }
 *   POST /api/v1/auth/me/password { current_password, password } · POST /api/v1/auth/me/avatar
 *   /api/v1/categories   list · all · meta · CRUD (JSON, or multipart with `image`) · POST /:id/image
 *   /api/v1/products     list · all · meta · CRUD · POST /:id/publish · POST /:id/archive
 *                        DELETE /:id moves to the trash: GET /trash · POST /:id/restore ·
 *                        DELETE /trash/:id (for good) · POST /import (CSV, all or none) ·
 *                        POST /export → 202 + a job
 *   /api/v1/jobs/:id     a job's status · GET /:id/download once it is done (your own jobs)
 *   /api/v1/saved-views  list · retrieve · create · update · patch · delete · POST /:id/pin
 *                        your own only: someone else's is a 404, even to an admin
 *   Records carry an ETag; PUT/PATCH with If-Match → 412 when someone saved since.
 *   /api/v1/customers    list · all · meta · CRUD
 *   /api/v1/orders       list · meta · retrieve · create · delete · POST /:id/{pay,cancel,refund}
 *                        list: customer_id, created_after, created_before (YYYY-MM-DD)
 *   /api/v1/orders/:orderId/notes   list · retrieve · create · update · patch · delete (nested)
 *   /api/v1/activity     list · meta: every change made through the API (read only)
 *   /api/v1/roles        list · retrieve · create · update (PUT) · delete   { name, permissions[] }
 *   /api/v1/users        list · retrieve · create · delete                 { email, password, role_id }
 *   /api/v1/staff        list · all · meta · retrieve · create · update · patch · delete
 *                        POST /:id/{change-password,assign-role,change-status}  (the same people as users)
 *                        POST /:id/avatar (multipart)
 *   GET  /media/...                           uploaded images (category images, avatars)
 *   /api/v1/price-list   list · retrieve · update   (a row for every product; no create)
 *   /api/v1/pricing-profiles   all · retrieve · create · delete   { name }
 *   /api/v1/pricing-profiles/:profileId/details   list · retrieve · update   (a row for every
 *                        product in that profile; no create)   { price }
 *   GET  /api/v1/permissions                  every permission code
 *
 * Permissions are Django style: GET needs `<collection>.view`, POST `.add`, PUT/PATCH `.change`,
 * DELETE `.delete`, actions `.change`. Creating a product also needs `categories.view`, an order
 * `products.view`, a user `roles.view`. Staff actions have their own: `staff.change_password`,
 * `staff.assign_role` (with `roles.view`) and `staff.change_status`. A suspended member cannot sign in. The admin has every permission, the viewer every `.view`.
 *   GET  /api/partner/v1/products             (X-Api-Key) published catalog
 *   /api/customer/v1     the shop's own API, for its mobile app; customers sign in apart from staff
 *                        POST /auth/sign-up { name, email, password } · POST /auth/login
 *                        GET /me · PATCH /me · GET /products · GET /products/:id (what is on sale, to anyone)
 *                        /orders: list · retrieve · create · POST /:id/cancel, your own only
 *                        An app whose user agent is older than SpectarumStore-App/2 → 426
 *   POST /__reset                             restore seed data
 *   GET  /__outbox · DELETE /__outbox         the emails the API sent (demo only)
 *   GET  /health
 *
 * JSON is snake_case; single records are wrapped in `{ data }`, lists in `{ data, meta }`.
 */
export function createApp(options: DemoApiOptions = {}) {
  const resolved: ResolvedOptions = {
    errorFormat: options.errorFormat ?? "drf",
    tokenTtlSeconds: options.tokenTtlSeconds ?? 900,
    allowReset: options.allowReset ?? true,
    now: options.now ?? Date.now,
  };
  const store = new Store(resolved.now);

  const v1 = new Hono<AppEnv>()
    // Every successful change, in the activity log.
    .use("*", recordActivity())
    .route("/auth", auth)
    .use("/categories/*", requireAuth(), requirePermissions("categories"))
    // Creating a product checks its category, so it needs to see categories too. An export
    // reads, so it needs only `products.view`; a restore undoes a delete.
    .use(
      "/products/*",
      requireAuth(),
      requirePermissions(
        "products",
        { POST: ["categories.view"] },
        { export: ["products.view"], restore: ["products.delete"] },
      ),
    )
    .use("/orders/*", requireAuth(), requirePermissions("orders", { POST: ["products.view"] }))
    .use("/customers/*", requireAuth(), requirePermissions("customers"))
    .use("/activity/*", requireAuth(), requirePermissions("activity"))
    // Your own jobs: no permission beyond having started them.
    .use("/jobs/*", requireAuth())
    .use("/saved-views/*", requireAuth())
    .use("/roles/*", requireAuth(), requirePermissions("roles"))
    .use("/users/*", requireAuth(), requirePermissions("users", { POST: ["roles.view"] }))
    // Staff need roles to pick from; each staff action has a permission of its own.
    .use(
      "/staff/*",
      requireAuth(),
      requirePermissions(
        "staff",
        { POST: ["roles.view"], PUT: ["roles.view"], PATCH: ["roles.view"] },
        {
          "change-password": ["staff.change_password"],
          "assign-role": ["staff.assign_role", "roles.view"],
          "change-status": ["staff.change_status"],
        },
      ),
    )
    .use("/price-list/*", requireAuth(), requirePermissions("price_list"))
    .use("/pricing-profiles/*", requireAuth(), requirePermissions("pricing_profiles"))
    .use("/permissions/*", requireAuth())
    .route("/categories", categories)
    .route("/products", products)
    .route("/orders", orders)
    .route("/customers", customers)
    .route("/activity", activity)
    .route("/jobs", jobs)
    .route("/saved-views", savedViews)
    .route("/roles", roles)
    .route("/users", users)
    .route("/staff", staff)
    .route("/price-list", priceList)
    .route("/pricing-profiles", pricingProfiles)
    .route("/permissions", permissions);

  const partner = new Hono<AppEnv>()
    .use("*", async (c, next) => {
      if (c.req.header("x-api-key") !== DEMO_PARTNER_KEY) {
        throw unauthorized("A valid X-Api-Key header is required.", "invalid_api_key");
      }
      await next();
    })
    .on("GET", ["/products", "/products/list"], (c) =>
      c.json({
        data: [...c.var.store.products.values()]
          .filter((product) => product.status === "published")
          .map(({ id, name, sku, price, stock }) => ({
            id,
            name,
            sku,
            price,
            in_stock: stock > 0,
          })),
      }),
    );

  const app = new Hono<AppEnv>({ strict: false })
    .use("*", async (c, next) => {
      c.set("store", store);
      c.set("options", resolved);
      await next();
    })
    .get("/health", (c) => c.json({ status: "ok" }))
    .post("/__reset", (c) => {
      if (!resolved.allowReset) throw new ApiError(404, "Not found.", "not_found");
      store.reset();
      return c.body(null, 204);
    })
    // The demo outbox: the emails the API "sent", newest first. A dev tool, like /__reset.
    .get("/__outbox", (c) => {
      if (!resolved.allowReset) throw new ApiError(404, "Not found.", "not_found");
      return c.json({ data: [...store.outbox.values()].reverse() });
    })
    .delete("/__outbox", (c) => {
      if (!resolved.allowReset) throw new ApiError(404, "Not found.", "not_found");
      store.outbox.clear();
      return c.body(null, 204);
    })
    .route("/api/v1", v1)
    .route("/api/partner/v1", partner)
    .route("/api/customer/v1", shop)
    .route("/media", media);

  app.notFound((c) =>
    renderError(c, new ApiError(404, "Not found.", "not_found"), resolved.errorFormat),
  );
  app.onError((error, c) => {
    if (error instanceof ApiError) return renderError(c, error, resolved.errorFormat);
    console.error(error);
    return renderError(
      c,
      new ApiError(500, "A server error occurred.", "server_error"),
      resolved.errorFormat,
    );
  });

  return Object.assign(app, { store });
}

export type DemoApp = ReturnType<typeof createApp>;
