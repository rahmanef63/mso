import { defineConfig } from "vite";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Test-only root. It lives under tests/ and is never referenced by the app
// build, so no fixture route can ship. The Svelte plugin alone is enough for
// the real ChatComposer + controller; SvelteKit is not involved.
const HERE = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  root: HERE,
  plugins: [svelte()],
  server: {
    host: "127.0.0.1",
    strictPort: true,
    fs: { allow: [path.resolve(HERE, "../..")] },
  },
});
