import { spawn } from "node:child_process";
import { serve } from "@hono/node-server";
import { createApp } from "@spectarum-examples/demo-api";
import { DEMO_USERS } from "@spectarum-examples/demo-api/credentials";

/**
 * Runs a command (`vitest run`) against the demo API on port 4010 (or PORT), where the app on
 * the Android emulator reaches it, as http://10.0.2.2:4010. Demo credentials only.
 */
const [command, ...args] = process.argv.slice(2);
if (!command) throw new Error("Usage: tsx with-demo-api.ts <command> [args…]");

const port = Number(process.env.PORT ?? 4010);
const server = await new Promise<ReturnType<typeof serve>>((resolve) => {
  const started = serve({ fetch: createApp().fetch, port }, () => resolve(started));
});

const child = spawn(command, args, {
  stdio: "inherit",
  env: {
    ...process.env,
    API_URL: `http://localhost:${port}`,
    API_EMAIL: DEMO_USERS.admin.email,
    API_PASSWORD: DEMO_USERS.admin.password,
  },
});
const code = await new Promise<number>((resolve) =>
  child.on("exit", (status) => resolve(status ?? 1)),
);
server.close();
process.exit(code);
