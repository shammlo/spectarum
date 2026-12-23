import type { AddressInfo } from "node:net";
import { serve } from "@hono/node-server";
import { createApp } from "@spectarum-examples/demo-api";
import {
  DEMO_CUSTOMERS,
  DEMO_PARTNER_KEY,
  DEMO_USERS,
} from "@spectarum-examples/demo-api/credentials";
import { afterAll, beforeAll } from "vitest";

export interface DemoApi {
  readonly url: string;
  /** Every request it got, as `GET /api/v1/categories`. */
  readonly requests: string[];
  /** The variables examples/demo-qa reads. */
  readonly env: Record<string, string>;
}

/** Serves the demo API while a test file runs. */
export function demoApi(): DemoApi {
  const requests: string[] = [];
  const api = { url: "", requests, env: {} as Record<string, string> };
  let server: ReturnType<typeof serve>;
  beforeAll(async () => {
    const app = createApp();
    const fetch = (request: Request) => {
      requests.push(`${request.method} ${new URL(request.url).pathname}`);
      return app.fetch(request);
    };
    await new Promise<void>((resolve) => {
      server = serve({ fetch, port: 0 }, () => resolve());
    });
    api.url = `http://localhost:${(server.address() as AddressInfo).port}`;
    Object.assign(api.env, {
      API_URL: api.url,
      ADMIN_EMAIL: DEMO_USERS.admin.email,
      ADMIN_PASSWORD: DEMO_USERS.admin.password,
      CUSTOMER_EMAIL: DEMO_CUSTOMERS.lena.email,
      CUSTOMER_PASSWORD: DEMO_CUSTOMERS.lena.password,
      OTHER_CUSTOMER_EMAIL: DEMO_CUSTOMERS.omar.email,
      OTHER_CUSTOMER_PASSWORD: DEMO_CUSTOMERS.omar.password,
      PARTNER_API_KEY: DEMO_PARTNER_KEY,
    });
  });
  afterAll(() => new Promise((resolve) => server.close(resolve)));
  return api;
}
