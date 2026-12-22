import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { listModularFeatures } from "@/lib/features/registry";

let work: string, store: string, pkg: string;
beforeEach(() => {
  work = mkdtempSync(path.join(os.tmpdir(), "mso-feature-pack-"));
  store = path.join(work, "store");
  pkg = path.join(work, "pkg");
});
afterEach(() => rmSync(work, { recursive: true, force: true }));

const cli = (...args: string[]) => spawnSync(process.execPath, [path.resolve("scripts/feature-pack.mjs"), ...args], {
  encoding: "utf8", env: { ...process.env, MSO_FEATURES_DIR: store },
});
const edit = (patch: Record<string, unknown>) => {
  const file = path.join(pkg, "manifest.json");
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, "utf8")), ...patch }));
};
const installed = () => listModularFeatures("owner", store).features;
const init = (title = "Ops Board") => expect(cli("init", pkg, "ops-board", title).status).toBe(0);

describe("feature:pack deploy", () => {
  it("publishes a package that the running server will list", () => {
    init();
    expect(cli("deploy", pkg).status).toBe(0);
    expect(installed()).toMatchObject([{ id: "ops-board", version: "0.1.0" }]);
  });

  it.each([
    ["an over-long title", { title: "x".repeat(61) }],
    ["a missing title", { title: undefined }],
    ["a manifest the server cannot read", { notes: "x".repeat(70 * 1024) }],
  ])("refuses %s and keeps the installed version", (_name, patch) => {
    init();
    expect(cli("deploy", pkg).status).toBe(0);
    edit({ version: "0.2.0", ...patch });
    const result = cli("deploy", pkg);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toMatch(/title|manifest/);
    expect(installed()).toMatchObject([{ version: "0.1.0" }]);
    expect(readdirSync(store)).toEqual(["ops-board"]);
  });

  it("refuses a dist file name that the server rejects", () => {
    init();
    writeFileSync(path.join(pkg, "dist", "a\\b.js"), "x");
    const result = cli("deploy", pkg);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("unsupported file name");
    expect(existsSync(path.join(store, "ops-board"))).toBe(false);
  });
});

describe("feature:pack init", () => {
  it("escapes the title in the generated page", () => {
    init("R&D <board>");
    const html = readFileSync(path.join(pkg, "dist", "index.html"), "utf8");
    expect(html).toContain("<title>R&amp;D &lt;board&gt;</title>");
    expect(html).not.toContain("<board>");
  });

  it("does not overwrite an existing package", () => {
    mkdirSync(path.join(pkg, "dist"), { recursive: true });
    writeFileSync(path.join(pkg, "dist", "index.html"), "my work");
    expect(cli("init", pkg, "ops-board", "Ops").status).not.toBe(0);
    expect(readFileSync(path.join(pkg, "dist", "index.html"), "utf8")).toBe("my work");
  });
});
