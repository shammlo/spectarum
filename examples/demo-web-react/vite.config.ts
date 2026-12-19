import { resolve } from "node:path";
import { getRequestListener } from "@hono/node-server";
import babel from "@rolldown/plugin-babel";
import tailwindcss from "@tailwindcss/vite";
import react, { reactCompilerPreset } from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

/**
 * `pnpm dev`: the demo API under /api inside Vite's own server, so the pages work with nothing
 * else running. Set API_ORIGIN to send /api to a running API instead.
 *
 * An edit to the API's source loads it again on the next request, as restarting an API server
 * would: its in-memory data starts over too.
 */
function demoApi(): Plugin {
  const apiSource = resolve(import.meta.dirname, "../demo-api/src");
  return {
    name: "demo-api",
    apply: "serve",
    configureServer(server) {
      if (process.env.API_ORIGIN) return;
      type Listener = ReturnType<typeof getRequestListener>;
      let listener: Promise<Listener> | undefined;
      const load = async () => {
        const { createApp } = (await server.ssrLoadModule(
          "@spectarum-examples/demo-api",
        )) as typeof import("@spectarum-examples/demo-api");
        return getRequestListener(createApp().fetch);
      };
      server.watcher.add(apiSource);
      server.watcher.on("change", (file) => {
        if (!file.startsWith(apiSource)) return;
        server.moduleGraph.invalidateAll();
        listener = undefined;
      });
      server.middlewares.use((req, res, next) => {
        // The API, its uploaded images, `POST /__reset` to put the demo data back, and the
        // demo outbox.
        const url = req.url ?? "";
        const forApi =
          url.startsWith("/api/") ||
          url.startsWith("/media/") ||
          url === "/__reset" ||
          url === "/__outbox";
        if (!forApi) {
          next();
          return;
        }
        listener ??= load();
        listener
          .then((handle) => handle(req, res))
          .catch((error: unknown) => {
            // A broken edit: show it, and try loading again on the next request.
            listener = undefined;
            next(error);
          });
      });
    },
  };
}

// The app is served under /app by server/server.ts, next to the demo API under /api.
export default defineConfig({
  base: "/app/",
  // React Compiler memoizes components and hooks, so the pages need no useMemo or useCallback.
  plugins: [react(), babel({ presets: [reactCompilerPreset()] }), tailwindcss(), demoApi()],
  // One bundle for a demo: the warning about its size is noise here.
  build: { chunkSizeWarningLimit: 1000 },
  resolve: { alias: { "@": resolve(import.meta.dirname, "./src") } },
  server: process.env.API_ORIGIN
    ? {
        proxy: {
          "/api": process.env.API_ORIGIN,
          "/media": process.env.API_ORIGIN,
          "/__outbox": process.env.API_ORIGIN,
        },
      }
    : {},
});
