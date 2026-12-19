import { defineConfig } from "vitest/config";

// What spectarum() would add; the tests call configure() themselves.
export default defineConfig({ test: { strictTags: false, tags: [{ name: "smoke" }] } });
