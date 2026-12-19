import { serve } from "@hono/node-server";
import { DEMO_USERS } from "@spectarum-examples/demo-api/credentials";
import { createWebApp } from "./app.ts";

const port = Number(process.env.PORT ?? 4020);

serve({ fetch: createWebApp().fetch, port }, (info) => {
  console.log(`Spectarum Store web forms on http://localhost:${info.port}/app`);
  console.log(`  admin: ${DEMO_USERS.admin.email} / ${DEMO_USERS.admin.password}`);
});
