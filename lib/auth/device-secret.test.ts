import { describe, expect, it } from "vitest";
import {
  DEVICE_SECRET_COOKIE,
  deviceSecretCookieAttrs,
  deviceSecretCookieName,
  generateDeviceSecret,
  hashDeviceSecret,
  HOST_DEVICE_SECRET_COOKIE,
  isBrowserDeviceClient,
  isValidSecretHash,
  readCookieHeaderValues,
  readDeviceSecretCandidates,
  sanitizeDeviceLabel,
  verifyDeviceSecret,
} from "./device-secret";

describe("sanitizeDeviceLabel", () => {
  it("strips shell metacharacters, quotes, control chars, and leading dashes", () => {
    expect(sanitizeDeviceLabel("$(touch /tmp/pwned)")).toBe("touch /tmp/pwned");
    expect(sanitizeDeviceLabel("`id`; rm -rf / | cat && echo 'hi' \"yo\"")).toBe("id rm -rf / cat echo hi yo");
    expect(sanitizeDeviceLabel("--role owner")).toBe("role owner");
    expect(sanitizeDeviceLabel("Chrome\x1b[31m\n\r\tmacOS")).toBe("Chrome 31m macOS");
  });

  it("preserves safe human-readable browser labels and enforces length + fallback", () => {
    expect(sanitizeDeviceLabel("Chrome \u00b7 macOS 15.2")).toBe("Chrome \u00b7 macOS 15.2");
    expect(sanitizeDeviceLabel("a".repeat(120)).length).toBe(80);
    expect(sanitizeDeviceLabel("$$$```---")).toBe("unknown device");
    expect(sanitizeDeviceLabel(null, "fallback")).toBe("fallback");
  });
});

describe("per-device secret crypto and verification", () => {
  it("generates unique 256-bit secrets and verifies matching SHA-256 hashes", () => {
    const s1 = generateDeviceSecret();
    const s2 = generateDeviceSecret();
    expect(s1).not.toBe(s2);
    expect(s1.length).toBeGreaterThanOrEqual(42);
    const hash = hashDeviceSecret(s1);
    expect(isValidSecretHash(hash)).toBe(true);
    expect(verifyDeviceSecret(s1, hash)).toBe(true);
    expect(verifyDeviceSecret(s2, hash)).toBe(false);
    expect(verifyDeviceSecret("", hash)).toBe(false);
    expect(verifyDeviceSecret("a".repeat(257), hash)).toBe(false);
    expect(verifyDeviceSecret(s1, "not-a-hash")).toBe(false);
  });
});

describe("device secret cookie parsing and attributes", () => {
  it("reads __Host-mso-device-secret ahead of mso-device-secret", () => {
    const req = new Request("https://mso.example.com/api/auth/login", {
      headers: {
        cookie: `${DEVICE_SECRET_COOKIE}=legacy-val; other=1; ${HOST_DEVICE_SECRET_COOKIE}=host%2Dval`,
      },
    });
    expect(readDeviceSecretCandidates(req)).toEqual(["host-val", "legacy-val"]);
    expect(readCookieHeaderValues(req, ["other"])).toEqual(["1"]);
  });

  it("detects browser clients via Sec-Fetch-Site or device cookies", () => {
    const bare = new Request("https://mso.example.com/api/auth/login");
    expect(isBrowserDeviceClient(bare)).toBe(false);

    const withFetchSite = new Request("https://mso.example.com/api/auth/login", {
      headers: { "sec-fetch-site": "same-origin" },
    });
    expect(isBrowserDeviceClient(withFetchSite)).toBe(true);

    const withCookie = new Request("https://mso.example.com/api/auth/login", {
      headers: { cookie: "mso-device=abcdef0123456789" },
    });
    expect(isBrowserDeviceClient(withCookie)).toBe(true);
  });

  it("uses __Host- prefix + Secure on HTTPS and non-Secure fallback on HTTP loopback", () => {
    const httpsReq = new Request("https://mso.example.com/api/auth/login");
    expect(deviceSecretCookieName(httpsReq)).toBe(HOST_DEVICE_SECRET_COOKIE);
    expect(deviceSecretCookieAttrs(httpsReq)).toMatchObject({
      httpOnly: true,
      secure: true,
      sameSite: "strict",
      path: "/",
    });

    const localReq = new Request("http://127.0.0.1:4005/api/auth/login", {
      headers: { host: "127.0.0.1:4005" },
    });
    expect(deviceSecretCookieName(localReq)).toBe(DEVICE_SECRET_COOKIE);
    expect(deviceSecretCookieAttrs(localReq)).toMatchObject({
      httpOnly: true,
      secure: false,
      sameSite: "strict",
      path: "/",
    });
  });
});
