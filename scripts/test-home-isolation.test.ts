import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { memoryBackupRoot } from "@/lib/memory-backup/service";

describe("test home isolation (vitest.setup.ts)", () => {
  it("gives every test file a private home, so default stores cannot reach the operator's ~/.mso", () => {
    expect(os.homedir()).not.toBe(os.userInfo().homedir);
    expect(path.basename(os.homedir())).toMatch(/^mso-vitest-home-/);
    expect(fs.statSync(os.homedir()).mode & 0o777).toBe(0o700);
    expect(memoryBackupRoot().startsWith(os.homedir() + path.sep)).toBe(true);
  });

  it("does not inherit OS_* settings of the surrounding shell", () => {
    const inherited = Object.keys(process.env).filter((name) => name.startsWith("OS_"));
    expect(inherited.filter((name) => name !== "OS_MCP_STORE" && name !== "OS_TOOL_FORGE_NODE_IMAGE")).toEqual([]);
  });
});
