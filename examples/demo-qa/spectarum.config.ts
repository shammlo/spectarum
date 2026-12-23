import { auth, defineConfig, env, errorAdapters } from "@spectarum/core";
import { schemaData } from "@spectarum/data";
import { type AdminPermission, access } from "./access.ts";
import type * as resources from "./resources.ts";

/**
 * The store has three APIs, one platform each:
 * - `admin`: the back office, signed in as a user; DRF-style errors, snake_case on the wire.
 * - `customer`: the shop's own, which its mobile app uses, signed in as a customer.
 * - `partner`: a read-only catalogue for partners, signed in with an API key.
 * All wrap responses in `{ data }`. Payloads are generated from each resource's create body, so
 * no resource needs a `sample`. One config for all, so cleanup and unique values are shared.
 */
const config = defineConfig({
  platforms: {
    admin: {
      baseUrl: env.url("API_URL"),
      prefix: "/api/v1",
      auth: auth.login({
        path: "/auth/login",
        credentials: {
          email: env("ADMIN_EMAIL"),
          password: env.secret("ADMIN_PASSWORD"),
        },
        share: "run",
      }),
      errors: errorAdapters.drf,
      response: { unwrap: "data", keys: "camel" },
      requestKeys: "snake",
    },
    customer: {
      baseUrl: env.url("API_URL"),
      prefix: "/api/customer/v1",
      auth: auth.login({
        path: "/auth/login",
        credentials: { email: env("CUSTOMER_EMAIL"), password: env.secret("CUSTOMER_PASSWORD") },
        share: "run",
      }),
      // The API tells its app from a browser by this, and turns away an app too old for it.
      headers: { "User-Agent": "SpectarumStore-App/2.0" },
      errors: errorAdapters.drf,
      response: { unwrap: "data", keys: "camel" },
      requestKeys: "snake",
    },
    partner: {
      baseUrl: env.url("API_URL"),
      prefix: "/api/partner/v1",
      auth: auth.apiKey("X-Api-Key", env.secret("PARTNER_API_KEY")),
      response: { unwrap: "data", keys: "camel" },
    },
  },
  access,
  data: schemaData(),
});

export default config;

declare module "@spectarum/core" {
  interface Register {
    config: typeof config;
    resources: typeof resources;
    permissions: AdminPermission;
  }
}
