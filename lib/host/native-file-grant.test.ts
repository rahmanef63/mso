import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const audit = vi.hoisted(() => vi.fn());
vi.mock("./audit", () => ({ audit }));

import { fileReadLimited, fileView, nativeFileGrant } from "./native-file-grant";

const READ = "/api/v1/fs/read";
const USAGE = "/api/v1/fs/usage";
let device = 0;
const actor = () => `device-${++device}`;

beforeEach(() => {
  audit.mockClear();
  for (const name of ["OS_FS_ALLOW_SENSITIVE", "OS_AGENT_PROFILES_DIR", "OS_INFRA_STORE"]) vi.stubEnv(name, undefined);
});
afterEach(() => vi.unstubAllEnvs());

describe.runIf(process.platform === "linux")("native file grant", () => {
  it.each([READ, USAGE])("hands the read roots of this process to one %s", (route) => {
    vi.stubEnv("OS_FS_READ_ROOTS", "/srv/a b:~/notes");
    const reply = nativeFileGrant(route, fileView(), actor());
    expect(reply.status).toBe(204);
    expect(reply.headers.get("cache-control")).toBe("no-store");
    expect(reply.headers.get("x-mso-native-files")).toBe(route);
    const settings = new URLSearchParams(reply.headers.get("x-mso-native-files-policy") ?? "");
    expect(settings.get("cwd")).toBe(process.cwd());
    expect(settings.getAll("root")).toEqual(["/srv/a b", `${settings.get("home")}/notes`]);
    expect([...new Set(settings.keys())]).toEqual(["home", "cwd", "root"]);
  });

  it("refuses without a session and says nothing about the settings", () => {
    const reply = nativeFileGrant(READ, fileView(), null);
    expect(reply.status).toBe(401);
    expect(reply.headers.has("x-mso-native-files-policy")).toBe(false);
  });

  it.each([
    ["OS_FS_ALLOW_SENSITIVE", "1"], ["OS_AGENT_PROFILES_DIR", "/srv/profiles"], ["OS_AGENT_PROFILES_DIR", ""], ["OS_INFRA_STORE", "/srv/infra.json"],
  ])("keeps the read when %s is set to %j", (name, value) => {
    vi.stubEnv(name, value);
    const reply = nativeFileGrant(READ, fileView(), actor());
    expect(reply.status).toBe(403);
    expect(reply.headers.has("x-mso-native-files")).toBe(false);
  });

  it.each([null, "", "0:mnt:[1]"])("keeps the read when the host sees other files (%j)", (view) => {
    expect(nativeFileGrant(READ, view, actor()).status).toBe(403);
  });

  it("shares one budget with the reads that Bun answers", () => {
    const reader = actor();
    for (let n = 0; n < 30; n += 1) {
      expect(fileReadLimited(reader)).toBe(false);
      expect(nativeFileGrant(READ, fileView(), reader).status).toBe(204);
    }
    const refused = nativeFileGrant(READ, fileView(), reader);
    expect(refused.status).toBe(429);
    expect(refused.headers.has("x-mso-native-files-policy")).toBe(false);
    expect(fileReadLimited(reader)).toBe(true);
    expect(audit).toHaveBeenCalledTimes(2);
    expect(audit).toHaveBeenCalledWith({ action: "fs.read", actor: reader, ok: false, detail: "rate-limited" });
    expect(nativeFileGrant(USAGE, fileView(), reader).status).toBe(204);
  });

  it("does not count a read that it hands back", () => {
    const reader = actor();
    for (let n = 0; n < 70; n += 1) nativeFileGrant(READ, "other", reader);
    expect(fileReadLimited(reader)).toBe(false);
  });
});
