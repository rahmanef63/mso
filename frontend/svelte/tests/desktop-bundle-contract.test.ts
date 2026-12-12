import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const TAURI_DIR = resolve(import.meta.dirname, "../../../rust-shell/desktop-tauri");

function readTauri(name: string): string {
  return readFileSync(resolve(TAURI_DIR, name), "utf8");
}

function parseCspDirectives(csp: string): Map<string, string[]> {
  const map = new Map<string, string[]>();
  for (const part of csp.split(";")) {
    const tokens = part.trim().split(/\s+/).filter(Boolean);
    if (tokens.length > 0) {
      const name = tokens[0].toLowerCase();
      const sources = map.get(name) ?? [];
      sources.push(...tokens.slice(1));
      map.set(name, sources);
    }
  }
  return map;
}

function packageValue(toml: string, key: string): string {
  const section = toml.match(/\[package\]([\s\S]*?)(?:\n\[|$)/);
  const match = section?.[1]?.match(new RegExp(`^${key}\\s*=\\s*"([^"]*)"`, "m"));
  assert.ok(match?.[1], `Cargo.toml [package] ${key} must be a string`);
  return match[1];
}

test("tauri.conf.json identifier is dev.manef.mso.desktop and the bundle is active", () => {
  const conf = JSON.parse(readTauri("tauri.conf.json"));
  assert.equal(conf.identifier, "dev.manef.mso.desktop");
  assert.equal(conf.bundle?.active, true);
  assert.equal(conf.productName, "MSO");
  assert.equal(conf.version, "0.1.0");
});

test("tauri.conf.json frontendDist points at the svelte build", () => {
  const conf = JSON.parse(readTauri("tauri.conf.json"));
  assert.equal(conf.build?.frontendDist, "../../frontend/svelte/build");
  const repoRoot = resolve(TAURI_DIR, "../..");
  assert.equal(
    resolve(TAURI_DIR, conf.build.frontendDist),
    resolve(repoRoot, "frontend/svelte/build"),
  );
});

test("tauri.conf.json CSP has no unsafe-eval and object-src is only none", () => {
  const conf = JSON.parse(readTauri("tauri.conf.json"));
  const csp = String(conf.app?.security?.csp ?? "");
  assert.ok(csp.length > 0, "CSP must be configured");
  assert.equal(/unsafe-eval/i.test(csp), false, "CSP must not allow unsafe-eval");

  const objectSrcHits = csp.match(/object-src/gi) ?? [];
  assert.equal(objectSrcHits.length, 1, "CSP must declare object-src once");
  const directives = parseCspDirectives(csp);
  assert.deepEqual(directives.get("object-src"), ["'none'"]);
});

test("capabilities grant only core:default to the main window", () => {
  const conf = JSON.parse(readTauri("tauri.conf.json"));
  const cap = JSON.parse(readTauri("capabilities/default.json"));
  const windowLabels = (conf.app?.windows ?? []).map((win: { label?: string }) => win.label);

  assert.equal(cap.identifier, "default");
  assert.deepEqual(conf.app?.security?.capabilities, ["default"]);
  assert.deepEqual(windowLabels, ["main"]);
  assert.deepEqual(cap.windows, ["main"]);
  assert.deepEqual(cap.permissions, ["core:default"]);
});

test("desktop-tauri Cargo.toml is the standalone Tauri v2 package", () => {
  const cargo = readTauri("Cargo.toml");
  const conf = JSON.parse(readTauri("tauri.conf.json"));
  assert.equal(packageValue(cargo, "name"), "mso-desktop-tauri");
  assert.equal(packageValue(cargo, "version"), conf.version);
  assert.match(cargo, /^\[workspace\]\s*$/m);
  assert.match(cargo, /mso-shell-core\s*=\s*\{\s*path\s*=\s*"\.\.\/crates\/mso-shell-core"\s*\}/);
  assert.match(cargo, /tauri\s*=\s*\{\s*version\s*=\s*"2",\s*features\s*=\s*\[\]\s*\}/);
});

test("example desktop workflow names ubuntu-24.04, macos-14, and windows-latest", () => {
  const workflow = readTauri("build-desktop.workflow.yml.example");
  const runners = [...workflow.matchAll(/^\s+os:\s*(\S+)\s*$/gm)].map((match) => match[1]);
  assert.deepEqual(runners, ["ubuntu-24.04", "macos-14", "windows-latest"]);
  assert.match(workflow, /runs-on:\s*\$\{\{\s*matrix\.os\s*\}\}/);
});
