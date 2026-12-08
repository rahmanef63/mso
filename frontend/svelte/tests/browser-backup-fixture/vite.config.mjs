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
    // No HMR socket: this harness makes no network request beyond the fixture
    // origin, and a live reload could re-run the mount after a refused import.
    hmr: false,
    fs: { allow: [path.resolve(HERE, "../..")] },
  },
});
