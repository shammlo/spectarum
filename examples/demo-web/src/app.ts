import { readFileSync } from "node:fs";
import { createApp, type DemoApiOptions } from "@spectarum-examples/demo-api";
import { Hono } from "hono";

const PUBLIC = new URL("../public/", import.meta.url);

/** Page path → file in `public/`. */
const PAGES: Record<string, string> = {
  "/app/login": "login.html",
  "/app/products/new": "products-new.html",
  "/app/products/:id{[0-9]+}/edit": "products-edit.html",
  "/app/categories/new": "categories-new.html",
  "/app/staff": "staff.html",
  "/app/staff/:id{[0-9]+}": "staff-detail.html",
  "/app/signup": "signup.html",
  "/app/welcome": "welcome.html",
};

const TYPES: Record<string, string> = {
  css: "text/css; charset=utf-8",
  html: "text/html; charset=utf-8",
  js: "text/javascript; charset=utf-8",
};

/**
 * Spectarum Store's web forms on top of the demo API: the API under `/api`, the pages under `/app`.
 *
 *   /app/login            sign in; the token is kept in sessionStorage
 *   /app/products/new     labels and ARIA errors, client and server validation, ARIA combobox, radios
 *   /app/products/:id/edit  the same form, loaded from the API and saved with PATCH
 *   /app/categories/new   data-spectarum-* hooks, a textarea and an image upload
 *   /app/staff            a data table (search, filters, sort headers, pages), add and edit in a
 *                         dialog, delete with a confirm dialog, toasts, buttons by permission
 *   /app/staff/:id        a staff member's detail page
 *   /app/signup           native constraint validation only, a conditional field, no backend
 *   /app/welcome          where signup lands
 */
export function createWebApp(options: DemoApiOptions = {}) {
  const read = (file: string) => readFileSync(new URL(file, PUBLIC), "utf8");
  const app = new Hono();
  for (const [path, file] of Object.entries(PAGES)) {
    app.get(path, (c) => c.body(read(file), 200, { "content-type": TYPES.html as string }));
  }
  app.get("/app/assets/:file{[a-z-]+\\.(css|js)}", (c) => {
    const file = c.req.param("file");
    const type = TYPES[file.split(".").pop() as string] as string;
    return c.body(read(file), 200, { "content-type": type });
  });
  app.get("/app", (c) => c.redirect("/app/products/new"));
  app.route("/", createApp(options));
  return app;
}
