import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { getManagedAppDefinition, isManagedAppId, listManagedAppDefinitions } from "./catalog";
import { MANAGED_APP_ACTIONS } from "./types";

describe("managed app catalog", () => {
  it("uses one shared catalog for Hermes, OpenClaw, 9Router, Orca, T3 Code and n8n", () => {
    const definitions = listManagedAppDefinitions();
    expect(definitions.map((item) => item.id)).toEqual(["hermes", "openclaw", "9router", "orca", "t3", "n8n"]);
    expect(new Set(definitions.map((item) => item.id)).size).toBe(6);
  });

  it("rejects arbitrary application ids and commands", () => {
    expect(isManagedAppId("hermes")).toBe(true);
    expect(isManagedAppId("openclaw")).toBe(true);
    expect(isManagedAppId("9router")).toBe(true);
    expect(isManagedAppId("orca")).toBe(true);
    expect(isManagedAppId("t3")).toBe(true);
    expect(isManagedAppId("n8n")).toBe(true);
    expect(isManagedAppId("hermes;rm -rf /")).toBe(false);
    expect(MANAGED_APP_ACTIONS).toEqual(["start", "stop", "restart", "backup"]);
  });

  it("keeps runtime-specific configuration separate", () => {
    const definitions = listManagedAppDefinitions();
    expect(new Set(definitions.map((item) => item.command)).size).toBe(definitions.length);
    expect(new Set(definitions.map((item) => item.stateDirName)).size).toBe(definitions.length);
    const hermes = getManagedAppDefinition("hermes");
    const openclaw = getManagedAppDefinition("openclaw");
    expect(hermes.serviceNames).not.toEqual(openclaw.serviceNames);
    expect(hermes.healthPath).toBe("/api/health");
  });
  it("keeps 9Router loopback-only unless public exposure is explicitly enabled", () => {
    const source = readFileSync(new URL("../../scripts/managed-app-9router", import.meta.url), "utf8");
    expect(source).toContain('EXPOSE_PUBLIC="${NINE_ROUTER_EXPOSE_PUBLIC:-0}"');
    expect(source).toContain('PROXY_NETWORK="${NINE_ROUTER_PROXY_NETWORK:-dokploy-network}"');
    expect(source).toContain('network_args=(--network "$PROXY_NETWORK")');
    expect(source).toContain('0) BIND=127.0.0.1');
    expect(source).toContain('-p "$BIND:$PORT:$PORT"');
    expect(source).not.toContain('-p "$PORT:$PORT"');
    expect(getManagedAppDefinition("9router").publicPort).toBeUndefined();
  });

  it("wires Orca to the repo-owned adapter and the systemd user backend", () => {
    const orca = getManagedAppDefinition("orca");
    // The reviewed adapter ships in this repo, so its presence must not count as
    // an install; the exact unit + a verified receipt do.
    expect(orca.installBackends).toEqual(["user-systemd"]);
    expect(orca.command).toBe(path.join(process.cwd(), "scripts", "managed-app-orca"));
    expect(orca.commandProvesInstall).toBe(false);
    expect(orca.serviceNames).toEqual(["mso-orca.service"]);
    // The managed root is MSO-owned state, never the operator's personal ~/.orca.
    expect(orca.homeDir).toMatch(/mso[/\\]orca$/);
  });

  it("wires T3 Code to the repo-owned adapter and the systemd user backend", () => {
    const t3 = getManagedAppDefinition("t3");
    expect(t3.installBackends).toEqual(["user-systemd"]);
    expect(t3.command).toBe(path.join(process.cwd(), "scripts", "managed-app-t3"));
    expect(t3.commandProvesInstall).toBe(false);
    expect(t3.serviceNames).toEqual(["t3-code.service"]);
    expect(t3.dashboardUrl).toBe("http://127.0.0.1:3773");
    expect(t3.healthPath).toBe("/api/auth/session");
    expect(t3.stateDirName).toBe(".t3");
  });

  it("wires n8n to the repo-owned Docker adapter on loopback 5678", () => {
    const n8n = getManagedAppDefinition("n8n");
    expect(n8n.installBackends).toEqual(["docker"]);
    expect(n8n.command).toBe(path.join(process.cwd(), "scripts", "managed-app-n8n"));
    expect(n8n.commandProvesInstall).toBe(false);
    expect(n8n.containerNames).toEqual(["n8n"]);
    expect(n8n.dashboardUrl).toBe("http://127.0.0.1:5678");
    expect(n8n.healthPath).toBe("/healthz");
    expect(n8n.stateDirName).toBe(".n8n");
    expect(n8n.publicPort).toBeUndefined();
  });

});

it("backs 9Router up from the directory its adapter actually mounts", async () => {
  vi.stubEnv("NINE_ROUTER_DATA", "/srv/9router");
  vi.resetModules();
  try {
    const catalog = await import("./catalog");
    const { stateDirFor } = await import("./backups");
    expect(stateDirFor(catalog.getManagedAppDefinition("9router"))).toBe("/srv/9router");
  } finally {
    vi.unstubAllEnvs();
  }
});
