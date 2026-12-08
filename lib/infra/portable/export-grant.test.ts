import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { authorizeRawCredentialExport, consumeRawCredentialExportGrant } from "./export-grant";

describe("raw credential export re-auth grant", () => {
  beforeEach(() => {
    vi.stubEnv("OS_LOGIN_PASSWORD", "correct-horse-battery-staple");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("issues a one-time grant bound to actor and selection", () => {
    const actor = `actor-ok-${Date.now()}-${Math.random()}`;
    const selection = [{ user: "u1", provider: "github", connection: "work" }];
    const { grant, expiresInSeconds } = authorizeRawCredentialExport(actor, "correct-horse-battery-staple", selection);
    expect(expiresInSeconds).toBe(90);
    expect(() => consumeRawCredentialExportGrant("other-actor", grant, selection)).toThrow(/raw_export_reauth_required/);

    const second = authorizeRawCredentialExport(actor, "correct-horse-battery-staple", selection);
    expect(() => consumeRawCredentialExportGrant(actor, second.grant, selection)).not.toThrow();
    // Consumed once only.
    expect(() => consumeRawCredentialExportGrant(actor, second.grant, selection)).toThrow(/raw_export_reauth_required/);
  });

  it("enforces rate limit BEFORE password verification so a rate-limited actor cannot succeed with a lucky guess", () => {
    const actor = `actor-rl-${Date.now()}-${Math.random()}`;
    for (let i = 0; i < 5; i += 1) {
      expect(() => authorizeRawCredentialExport(actor, `wrong-password-${i}`, null)).toThrow(/bad_password/);
    }
    // 6th call carries the EXACT right password, yet MUST fail with 429 reauth_rate_limited.
    try {
      authorizeRawCredentialExport(actor, "correct-horse-battery-staple", null);
      expect.unreachable("expected reauth_rate_limited");
    } catch (err) {
      expect(err).toMatchObject({ message: "reauth_rate_limited", status: 429 });
    }
  });
});
