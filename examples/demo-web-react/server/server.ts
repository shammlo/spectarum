import { readFile } from "node:fs/promises";
import { serve } from "@hono/node-server";
import { createApp } from "@spectarum-examples/demo-api";
import { DEMO_USERS } from "@spectarum-examples/demo-api/credentials";
import { Hono } from "hono";

/**
 * Spectarum Store's web pages in React (shadcn/ui on Base UI), built by Vite into `dist`, served
 * under `/app` next to the demo API under `/api`: the same URLs as the plain HTML demo
 * (`examples/demo-web`), so the same specs run against both.
 */
const DIST = new URL("../dist/", import.meta.url);
const TYPES: Record<string, string> = {
  css: "text/css; charset=utf-8",
  js: "text/javascript; charset=utf-8",
  svg: "image/svg+xml",
  woff2: "font/woff2",
};

const app = new Hono();
app.get("/app/assets/:file", async (c) => {
  const file = c.req.param("file");
  if (!/^[\w.-]+$/.test(file)) return c.notFound();
  const type = TYPES[file.split(".").pop() ?? ""] ?? "application/octet-stream";
  return c.body(await readFile(new URL(`assets/${file}`, DIST)), 200, { "content-type": type });
});
// Files from public/, copied to the top of dist.
app.get("/app/favicon.svg", async (c) =>
  c.body(await readFile(new URL("favicon.svg", DIST)), 200, { "content-type": TYPES.svg ?? "" }),
);
// Every page is the same single-page app; React Router shows the page for the URL.
const page = async () => readFile(new URL("index.html", DIST), "utf8");
app.get("/app", async (c) => c.html(await page()));
app.get("/app/*", async (c) => c.html(await page()));
app.route("/", createApp());

const port = Number(process.env.PORT ?? 4021);
serve({ fetch: app.fetch, port }, (info) => {
  console.log(`Spectarum Store (React) on http://localhost:${info.port}/app`);
  console.log(`  admin: ${DEMO_USERS.admin.email} / ${DEMO_USERS.admin.password}`);
});
