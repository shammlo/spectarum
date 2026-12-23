import { serve } from "@hono/node-server";
import { createApp } from "@spectarum-examples/demo-api";
import {
  DEMO_CUSTOMERS,
  DEMO_PARTNER_KEY,
  DEMO_USERS,
} from "@spectarum-examples/demo-api/credentials";
import verifyNoLeftovers from "./verify-no-leftovers.ts";

const port = Number(process.env.DEMO_PORT ?? 4013);

/**
 * Vitest global setup: starts the demo API and, after the run, fails if anything the run created
 * is left. Playwright starts it with `webServer` instead. Demo credentials only.
 */
export default async function startDemoApi(): Promise<() => Promise<void>> {
  process.env.API_URL ??= `http://localhost:${port}`;
  process.env.ADMIN_EMAIL ??= DEMO_USERS.admin.email;
  process.env.ADMIN_PASSWORD ??= DEMO_USERS.admin.password;
  process.env.CUSTOMER_EMAIL ??= DEMO_CUSTOMERS.lena.email;
  process.env.CUSTOMER_PASSWORD ??= DEMO_CUSTOMERS.lena.password;
  process.env.OTHER_CUSTOMER_EMAIL ??= DEMO_CUSTOMERS.omar.email;
  process.env.OTHER_CUSTOMER_PASSWORD ??= DEMO_CUSTOMERS.omar.password;
  process.env.PARTNER_API_KEY ??= DEMO_PARTNER_KEY;
  const server = await new Promise<ReturnType<typeof serve>>((resolve) => {
    const started = serve({ fetch: createApp().fetch, port }, () => resolve(started));
  });
  return async () => {
    try {
      await verifyNoLeftovers();
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  };
}
