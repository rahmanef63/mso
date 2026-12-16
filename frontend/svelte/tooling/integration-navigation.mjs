import { svelte } from "@sveltejs/vite-plugin-svelte";
import { fileURLToPath } from "node:url";
import { build } from "vite";

const entry = fileURLToPath(new URL(
  "../src/lib/integrations/manager-provider-navigation.ts",
  import.meta.url,
));

export async function buildIntegrationNavigation(outDir) {
  await build({
    configFile: false,
    publicDir: false,
    plugins: [svelte({ configFile: false })],
    build: {
      outDir,
      emptyOutDir: false,
      // The manager allows only the nonced entry script. Include its dependencies here.
      lib: {
        entry,
        name: "MsoIntegrationNavigation",
        formats: ["iife"],
        fileName: () => "assets/integration-provider-nav.js",
      },
    },
  });
}
