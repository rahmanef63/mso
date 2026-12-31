import path from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { clearCredentialRootsCache, directoryCredentialCheck, isCredentialPath } from "./path-credentials";

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); clearCredentialRootsCache(); });

it("matches whole-policy checks, including credentials relocated during a listing", () => {
  const parent = path.resolve("/synthetic/home/work");
  vi.stubEnv("OS_AGENT_PROFILES_DIR", parent + "/restricted");
  vi.stubEnv("OS_FS_ALLOW_SENSITIVE", "0");
  const hidden = directoryCredentialCheck(parent);
  const verify = () => {
    for (const name of ["plain", ".env", ".env.example", ".npmrc.bak", "id_rsa", "cert.PEM", "restricted", "../other"]) {
      const child = path.resolve(parent, name);
      expect(hidden(child)).toBe(isCredentialPath(child));
    }
  };
  verify();
  expect(hidden(parent + "/restricted")).toBe(true);
  vi.stubEnv("OS_AGENT_PROFILES_DIR", parent + "/plain");
  verify();
  expect(hidden(parent + "/plain")).toBe(true);
  vi.stubEnv("OS_AGENT_PROFILES_DIR", path.dirname(parent));
  clearCredentialRootsCache();
  verify();
  expect(hidden(parent + "/plain")).toBe(true);
  const later = performance.now() + 6_000;
  vi.spyOn(performance, "now").mockReturnValue(later);
  verify();
});
