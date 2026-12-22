import { defineConfig } from "vite";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Test-only root under tests/. The shipping build never references it.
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
