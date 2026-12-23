import { tmpdir } from "node:os";
import path from "node:path";
import { defineConfig } from "vitest/config";

// Not part of the unit suite: it needs a real browser and a non-root user. See docs/AGENT-PROFILES.md.
export default defineConfig({
  cacheDir: path.join(tmpdir(), "mso-agent-browser-vite"),
  resolve: { alias: { "@": path.resolve(import.meta.dirname, "../..") } },
  test: { fsModuleCache: false, include: ["scripts/e2e/agent-browser-profile-real.ts"], testTimeout: 60_000, hookTimeout: 60_000 },
});
