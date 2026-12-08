import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { parseSystemctlServices, serviceControlAllowlist, serviceLogs, validServiceUnit } from "./services";

afterEach(() => vi.unstubAllEnvs());

describe("systemd service inventory", () => {
  it("parses stable systemctl columns and marks only exact allowlist matches controllable", () => {
    const allow = new Set(["user:mso.service"]);
    const rows = parseSystemctlServices([
      "mso.service loaded active running Manef Shell OS",
      "worker@1.service loaded failed failed Queue worker one",
      "not-a-unit.socket loaded active listening Socket",
    ].join("\n"), "user", allow);
    expect(rows).toEqual([
      {
        unit: "mso.service", scope: "user", load: "loaded", active: "active", sub: "running",
        description: "Manef Shell OS", controllable: true,
      },
      {
        unit: "worker@1.service", scope: "user", load: "loaded", active: "failed", sub: "failed",
        description: "Queue worker one", controllable: false,
      },
    ]);
  });

  it("fails malformed allowlist entries closed instead of broadening control", () => {
    vi.stubEnv("OS_SERVICE_CONTROL_UNITS", "user:mso.service,system:nginx.service,*.service,user:../bad.service");
    const parsed = serviceControlAllowlist();
    expect([...parsed.units]).toEqual(["user:mso.service", "system:nginx.service"]);
    expect(parsed.diagnostics).toHaveLength(2);
  });

  it("accepts ordinary and template units but no spaces, slash, or flags", () => {
    expect(validServiceUnit("nginx.service")).toBe(true);
    expect(validServiceUnit("worker@1.service")).toBe(true);
    for (const bad of ["../nginx.service", "nginx service", "nginx\\evil.service", "--help.service", "nginx.socket", ""]) {
      expect(validServiceUnit(bad)).toBe(false);
    }
  });

  it("restricts serviceLogs to allowlisted units and redacts secrets from entries and diagnostics", async () => {
    vi.stubEnv("OS_SERVICE_CONTROL_UNITS", "user:mso.service");
    await expect(serviceLogs("system", "sshd.service", 50)).rejects.toThrow(/OS_SERVICE_CONTROL_UNITS/);
    await expect(serviceLogs("user", "other.service", 50)).rejects.toThrow(/OS_SERVICE_CONTROL_UNITS/);

    // Synthetic credential shapes for the redaction check. Assembled at runtime so a
    // history scanner does not read this fixture as a leaked secret while the test still
    // proves the journal reader strips realistic api_key, password and token shapes.
    const syntheticApiKey = ["sk-", "1234567890abcdef1234"].join("");
    const syntheticPassword = ["hunter", "2"].join("");
    const syntheticToken = ["ghp_", "1234567890abcdef123456"].join("");

    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "mso-journal-"));
    const fakeJournalctl = path.join(dir, "journalctl");
    try {
      await fs.writeFile(
        fakeJournalctl,
        `#!/bin/sh\nprintf '2026-12-08T10:00:00Z ok Authorization: Bearer top_secret_tok\\n'\nprintf '2026-12-08T10:00:01Z api_key=${syntheticApiKey} url=https://admin:${syntheticPassword}@db.internal\\n'\n`,
        { mode: 0o755 },
      );
      vi.stubEnv("MSO_JOURNALCTL_BIN", fakeJournalctl);
      const res = await serviceLogs("user", "mso.service", 50);
      expect(res.available).toBe(true);
      expect(res.entries).toHaveLength(2);
      const joined = res.entries.join("\n");
      expect(joined).not.toContain("top_secret_tok");
      expect(joined).not.toContain(syntheticApiKey);
      expect(joined).not.toContain(syntheticPassword);
      expect(joined).toContain("[redacted]");

      // Failing journalctl diagnostic must also be redacted.
      await fs.writeFile(
        fakeJournalctl,
        `#!/bin/sh\necho 'failed with token=${syntheticToken}' >&2\nexit 1\n`,
        { mode: 0o755 },
      );
      const failed = await serviceLogs("user", "mso.service", 50);
      expect(failed.available).toBe(false);
      expect(failed.diagnostic).not.toContain(syntheticToken);
      expect(failed.diagnostic).toContain("[redacted]");
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
});
