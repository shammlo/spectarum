import { serve } from "@hono/node-server";
import { createApp, DEMO_USERS, type ErrorFormat } from "./app.ts";

const port = Number(process.env.PORT ?? 4010);
const errorFormat = (process.env.DEMO_ERROR_FORMAT ?? "drf") as ErrorFormat;
const tokenTtlSeconds = Number(process.env.DEMO_TOKEN_TTL ?? 900);

if (errorFormat !== "drf" && errorFormat !== "problem") {
  throw new Error(`DEMO_ERROR_FORMAT must be "drf" or "problem", got "${errorFormat}".`);
}

const app = createApp({ errorFormat, tokenTtlSeconds });

serve({ fetch: app.fetch, port }, (info) => {
  console.log(`Spectarum Store demo API on http://localhost:${info.port}`);
  console.log(`  error format: ${errorFormat}, token ttl: ${tokenTtlSeconds}s`);
  console.log(`  admin: ${DEMO_USERS.admin.email} / ${DEMO_USERS.admin.password}`);
});
