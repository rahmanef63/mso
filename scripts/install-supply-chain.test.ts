import fs from "node:fs";
import { describe, expect, it } from "vitest";

describe("installer bootstrap supply chain", () => {
  const source = fs.readFileSync("scripts/install-core.sh", "utf8");
  const runtimeBuild = fs.readFileSync("scripts/install/runtime-build.sh", "utf8");
  const service = fs.readFileSync("scripts/install/service.sh", "utf8");
  const selfUpdate = fs.readFileSync("scripts/self-update.sh", "utf8");
  const msoUpdate = fs.readFileSync("scripts/mso-update", "utf8");
  const envExample = fs.readFileSync(".env.example", "utf8");

  it("pins NodeSource setup to an immutable repository commit and SHA-256", () => {
    expect(source).toMatch(/NODESOURCE_SETUP_COMMIT="[0-9a-f]{40}"/);
    expect(source).toMatch(/NODESOURCE_SETUP_SHA256="[0-9a-f]{64}"/);
    expect(source).toContain("raw.githubusercontent.com/nodesource/distributions/$NODESOURCE_SETUP_COMMIT/scripts/deb/setup_22.x");
    expect(source).toContain('sha256sum "$setup"');
    expect(source).not.toMatch(/deb\.nodesource\.com\/setup_22\.x\s*\|\s*(?:sudo_do\s+-E\s+)?bash/);
  });

  it("enforces frozen lockfiles in installer and self-update without unfrozen fallback", () => {
    expect(runtimeBuild).toContain("bun install --frozen-lockfile");
    expect(runtimeBuild).not.toContain("|| bun install");
    expect(runtimeBuild).not.toMatch(/\bbun install\s*(?:\|\||&&|;|\)|$)/m);
    expect(selfUpdate).toContain("bun install --frozen-lockfile");
    expect(selfUpdate).not.toMatch(/^\s*bun install\s*(?:\|\||$)/m);
    expect(msoUpdate).toContain("bun install --frozen-lockfile");
    expect(msoUpdate).not.toMatch(/\bbun install\s*(?:\|\||&&|;|\)|$)/m);
  });

  it("defaults fresh installs and .env.example to safe MCP and read-root defaults", () => {
    expect(runtimeBuild).toContain("NODE_ENV=production");
    expect(runtimeBuild).toContain("OS_MCP_ENABLED=0");
    expect(runtimeBuild).toContain("OS_MCP_MAX_SCOPE=read");
    expect(runtimeBuild).not.toMatch(/^OS_MCP_ENABLED=1$/m);
    expect(runtimeBuild).not.toMatch(/^OS_MCP_MAX_SCOPE=exec$/m);
    expect(service).toContain("Environment=NODE_ENV=production");
    expect(envExample).not.toMatch(/^#?\s*OS_FS_READ_ROOTS=\/\s*$/m);
    expect(envExample).toMatch(/^OS_MCP_ENABLED=0$/m);
    expect(envExample).toMatch(/^OS_MCP_MAX_SCOPE=read$/m);
  });
});
