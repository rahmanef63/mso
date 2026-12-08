import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  isEphemeralViewerDeviceId,
  MAX_EPHEMERAL_VIEWER_TTL_MS,
  MIN_SECRET_LEN,
  signSession,
  verifySession,
} from "./session";
import { isValidDeviceId, currentSessionPolicy } from "./device-store";
import {
  isActiveEphemeralViewerSession,
  mintEphemeralViewerSession,
  revokeEphemeralViewerSession,
} from "./ephemeral-viewer";
import { getSessionContext, requireSession } from "./require-session";
import { liveSessionAuthorized } from "./live-authorization";

const SECRET = "e".repeat(MIN_SECRET_LEN);
let tmpDir = "";

beforeEach(async () => {
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "mso-ephemeral-viewer-"));
  vi.stubEnv("OS_SESSION_SECRET", SECRET);
  vi.stubEnv("OS_DEVICE_STORE", path.join(tmpDir, "auth-devices.json"));
  vi.stubEnv("NEXT_PUBLIC_OS_DEMO", "0");
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await fs.rm(tmpDir, { recursive: true, force: true });
});

describe("ephemeral viewer sessions (M8)", () => {
  it("mints a synthetic viewer-only session that cannot collide with real device ids or escalate roles", async () => {
    const policy = await currentSessionPolicy("host");
    const ephemeral = mintEphemeralViewerSession(policy, SECRET, 60_000);
    try {
      expect(isEphemeralViewerDeviceId(ephemeral.deviceId)).toBe(true);
      expect(isValidDeviceId(ephemeral.deviceId)).toBe(false);
      expect(isActiveEphemeralViewerSession(ephemeral.deviceId)).toBe(true);

      const reader = () => [{ value: ephemeral.token }];
      const ctx = await getSessionContext(reader);
      expect(ctx).not.toBeNull();
      expect(ctx?.role).toBe("viewer");
      expect(ctx?.device.role).toBe("viewer");
      expect(ctx?.session.ephemeral_viewer).toBe(true);

      await expect(requireSession("viewer", reader)).resolves.toBe(true);
      await expect(requireSession("operator", reader)).resolves.toBe(false);
      await expect(requireSession("owner", reader)).resolves.toBe(false);

      const verified = verifySession(ephemeral.token, SECRET)!;
      await expect(liveSessionAuthorized(verified, "viewer")).resolves.toBe(true);
      await expect(liveSessionAuthorized(verified, "operator")).resolves.toBe(false);
      await expect(liveSessionAuthorized(verified, "owner")).resolves.toBe(false);
    } finally {
      ephemeral.revoke();
    }

    // Revocation takes effect immediately
    expect(isActiveEphemeralViewerSession(ephemeral.deviceId)).toBe(false);
    const reader = () => [{ value: ephemeral.token }];
    await expect(getSessionContext(reader)).resolves.toBeNull();
    await expect(requireSession("viewer", reader)).resolves.toBe(false);
    const verified = verifySession(ephemeral.token, SECRET)!;
    await expect(liveSessionAuthorized(verified, "viewer")).resolves.toBe(false);
  });

  it("clamps TTL to MAX_EPHEMERAL_VIEWER_TTL_MS and rejects weak secrets", async () => {
    const policy = await currentSessionPolicy("host");
    expect(() => mintEphemeralViewerSession(policy, "short")).toThrow(/OS_SESSION_SECRET/);
    const ephemeral = mintEphemeralViewerSession(policy, SECRET, 999_999_999);
    try {
      const payload = verifySession(ephemeral.token, SECRET)!;
      expect(payload.expires_at - payload.issued_at).toBeLessThanOrEqual(MAX_EPHEMERAL_VIEWER_TTL_MS);
    } finally {
      revokeEphemeralViewerSession(ephemeral.deviceId);
    }
  });

  it("rejects forged ephemeral payloads with oversized TTL, missing flag, or real device ids", () => {
    const now = Date.now();
    const base = { cookie_scope: "host", cookie_epoch: "epoch-0000000000000000" };

    // Oversized TTL
    const tooLong = signSession(
      { ...base, issued_at: now, expires_at: now + MAX_EPHEMERAL_VIEWER_TTL_MS + 10_000, device_id: "ephemeral-viewer-" + "a".repeat(32), ephemeral_viewer: true },
      SECRET,
    );
    expect(verifySession(tooLong, SECRET)).toBeNull();

    // Ephemeral prefix without ephemeral_viewer flag
    const missingFlag = signSession(
      { ...base, issued_at: now, expires_at: now + 30_000, device_id: "ephemeral-viewer-" + "b".repeat(32) },
      SECRET,
    );
    expect(verifySession(missingFlag, SECRET)).toBeNull();

    // Real device id with ephemeral_viewer: true
    const realId = signSession(
      { ...base, issued_at: now, expires_at: now + 30_000, device_id: "a".repeat(32), ephemeral_viewer: true },
      SECRET,
    );
    expect(verifySession(realId, SECRET)).toBeNull();
  });
});
