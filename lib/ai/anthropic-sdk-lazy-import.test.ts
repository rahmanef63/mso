import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// `@anthropic-ai/sdk` is a 27 MB package whose module graph costs ~800 ms to
// evaluate. It is externalized by Vitest, so every isolated test file that
// reaches it through a static import pays that cost inside its own worker. Only
// two runtime modules need the SDK, and both need it late (inside the request
// that actually talks to an Anthropic-compatible endpoint), so the import stays
// dynamic and type-only. A static import here silently adds ~5 s to the suite.
const ROOT = path.resolve(import.meta.dirname, "../..");
const RUNTIME_IMPORTERS = ["lib/ai/selected-model-stream.ts", "app/api/models/test/handler.ts"];

describe("Anthropic SDK stays a lazy import", () => {
  it.each(RUNTIME_IMPORTERS)("%s does not statically import the SDK", (file) => {
    const source = readFileSync(path.join(ROOT, file), "utf8");
    const staticImport = /^\s*import\s+(?!type\b)[^;]*from\s+["']@anthropic-ai\/sdk["']/m;
    expect(source).not.toMatch(staticImport);
    expect(source).toMatch(/await import\(["']@anthropic-ai\/sdk["']\)/);
  });
});
