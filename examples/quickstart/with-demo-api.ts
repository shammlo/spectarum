import { spawn } from "node:child_process";
import { serve } from "@hono/node-server";
import { createApp } from "@spectarum-examples/demo-api";
import { DEMO_USERS } from "@spectarum-examples/demo-api/credentials";

/**
 * Not part of the guide: runs a command (`playwright test`, `vitest run`) against the demo API,
 * with the environment the guide asks you to set. Demo credentials only.
 */
const [command, ...args] = process.argv.slice(2);
if (!command) throw new Error("Usage: tsx with-demo-api.ts <command> [args…]");

const server = await new Promise<ReturnType<typeof serve>>((resolve) => {
  const started = serve({ fetch: createApp().fetch, port: 0 }, () => resolve(started));
});
const address = server.address();
const port = typeof address === "object" && address ? address.port : 0;

// Async, so this process keeps serving the API while the command runs.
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
