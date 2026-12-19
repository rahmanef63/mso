import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const { normalizeApproved, parseApprovalArgs, roleOf } = require("./lib/device-role-cli") as {
  normalizeApproved: (raw: unknown) => Record<string, { role: string }>;
  parseApprovalArgs: (args: string[]) => { id: string; label: string; role: string };
  roleOf: (entry: unknown) => string;
};

describe("local device role CLI helpers", () => {
  it("keeps legacy role-less approvals as owner but fails malformed roles down to viewer", () => {
    expect(roleOf({ label: "legacy" })).toBe("owner");
    expect(roleOf({ role: "operator" })).toBe("operator");
    expect(roleOf({ role: "admin" })).toBe("viewer");
    expect(normalizeApproved({ a: { label: "legacy" }, b: { role: "root" } })).toEqual({
      a: { label: "legacy", role: "owner" },
      b: { role: "viewer" },
    });
  });

  it("rotates derived session permissions after each CLI role change", () => {
    const { setRoleResult } = require("./lib/device-role-cli");
    const device = { role: "owner", roleRevision: "old" };
    const change = (role: string) => setRoleResult({
      args: ["--set-role", "fixture", role], deviceIdRe: /^fixture$/,
      read: () => ({ approved: { fixture: device, other: { role: "owner" } } }),
      write: () => {}, withMutation: (mutate: () => unknown) => mutate(),
    });
    change("viewer");
    const revision = device.roleRevision;
    expect(revision).not.toBe("old");
    change("owner");
    expect(device.roleRevision).not.toBe(revision);
    expect(device.roleRevision).not.toBe("old");
  });

  it("parses a quoted label independently from the explicit role option", () => {
    expect(parseApprovalArgs(["abc", "my phone", "--role", "viewer"])).toEqual({
      id: "abc", label: "my phone", role: "viewer",
    });
    expect(parseApprovalArgs(["abc", "recovery owner"])).toEqual({
      id: "abc", label: "recovery owner", role: "owner",
    });
  });
});
