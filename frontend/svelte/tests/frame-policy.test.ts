import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { FRAME_POLICIES, framePolicy } from "../src/lib/shell/frame-policy.ts";

const LIB = fileURLToPath(new URL("../src/lib/", import.meta.url));
const svelteFiles = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
  const path = join(dir, name);
  return statSync(path).isDirectory() ? svelteFiles(path) : path.endsWith(".svelte") ? [path] : [];
});

test("only EmbeddedFrame renders an iframe element", () => {
  const offenders = svelteFiles(LIB)
    .filter((file) => file !== join(LIB, "shell", "EmbeddedFrame.svelte"))
    .filter((file) => /<iframe\b/i.test(readFileSync(file, "utf8").replace(/<!-{2}[\s\S]*?-{2}>/g, "")));
  assert.deepEqual(offenders, []);
});

test("EmbeddedFrame never sends a referrer and reads its sandbox from the policy table", () => {
  const frame = readFileSync(join(LIB, "shell/EmbeddedFrame.svelte"), "utf8");
  assert.match(frame, /referrerpolicy="no-referrer"/);
  assert.match(frame, /sandbox=\{rules\.sandbox \?\? undefined\}/);
  assert.doesNotMatch(frame, /sandbox="/);
});

test("every frame policy except the same-origin PDF viewer is sandboxed", () => {
  for (const [id, policy] of Object.entries(FRAME_POLICIES)) {
    if (id === "document") assert.equal(policy.sandbox, null);
    else assert.equal(typeof policy.sandbox === "string" && policy.sandbox.length > 0, true, id);
  }
});

test("frame policies keep the sandbox each surface had before the shared frame", () => {
  const tokens = (id: Parameters<typeof framePolicy>[0]) => (framePolicy(id).sandbox ?? "").split(" ").sort();
  assert.deepEqual(tokens("package-preview"), ["allow-scripts"]);
  assert.deepEqual(tokens("registered-app"), ["allow-forms", "allow-same-origin", "allow-scripts"]);
  assert.deepEqual(tokens("managed-dashboard"), ["allow-downloads", "allow-forms", "allow-modals", "allow-same-origin", "allow-scripts"]);
  assert.deepEqual(tokens("runtime-workspace"), ["allow-downloads", "allow-forms", "allow-popups", "allow-same-origin", "allow-scripts"]);
  assert.deepEqual(tokens("camoufox-viewer"), ["allow-forms", "allow-popups", "allow-same-origin", "allow-scripts"]);
  assert.deepEqual(tokens("t3-connect"), ["allow-forms", "allow-same-origin", "allow-scripts"]);
  assert.equal(framePolicy("runtime-workspace").allow, "clipboard-read; clipboard-write; fullscreen");
  assert.equal(framePolicy("camoufox-viewer").allow, "clipboard-read; clipboard-write; fullscreen");
});

test("each embed uses the policy for its own trust boundary", () => {
  const surfaces: Record<keyof typeof FRAME_POLICIES, string> = {
    "package-preview": "catalog/FeatureCard.svelte",
    "registered-app": "catalog/AppStoreView.svelte",
    "managed-dashboard": "managed-apps/AppDetailDrawer.svelte",
    "runtime-workspace": "runtime-apps/N8nApp.svelte",
    "camoufox-viewer": "runtime-apps/CamoufoxViewer.svelte",
    "t3-connect": "runtime-apps/T3Workspace.svelte",
    document: "media/MediaStage.svelte",
  };
  for (const [id, path] of Object.entries(surfaces)) {
    const src = readFileSync(join(LIB, path), "utf8");
    const policies = Array.from(src.matchAll(/<EmbeddedFrame\b[^>]*?\bpolicy="([^"]+)"/g), (match) => match[1]);
    assert.deepEqual(policies, [id], path);
  }
});
