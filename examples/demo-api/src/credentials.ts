/** Credentials for the demo only. They exist nowhere but the demo's in-memory store. */
export const DEMO_USERS = {
  admin: { email: "admin@spectarum.store", password: "spectarum-admin" },
  viewer: { email: "viewer@spectarum.store", password: "spectarum-viewer" },
} as const;

export const DEMO_PARTNER_KEY = "demo-partner-key";
