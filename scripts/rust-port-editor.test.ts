// The embedded response is a build artifact of the server-only command list.
// This guard compares property order, descriptions and schemas as wire bytes.
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { HEADLESS_TOOLS } from "../lib/image-editor/lib/headless/run";

test("standalone editor catalog matches the Bun response byte for byte", () => {
  const data = readFileSync("rust-shell/crates/mso-server/src/editor-tools.json", "utf8");
  expect(data).toBe(JSON.stringify({ tools: HEADLESS_TOOLS }));
});
