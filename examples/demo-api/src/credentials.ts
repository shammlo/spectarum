/** Credentials for the demo only. They exist nowhere but the demo's in-memory store. */
export const DEMO_USERS = {
  admin: { email: "admin@spectarum.store", password: "spectarum-admin" },
  viewer: { email: "viewer@spectarum.store", password: "spectarum-viewer" },
} as const;

/** Customers with an account in the shop's app; the other seeded ones have none. */
export const DEMO_CUSTOMERS = {
  lena: { email: "lena@example.com", password: "spectarum-lena" },
  omar: { email: "omar@example.com", password: "spectarum-omar" },
} as const;

export const DEMO_PARTNER_KEY = "demo-partner-key";
