import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { runHermesTurn } from "./hermes-runner";

describe("runHermesTurn env isolation", () => {
  it("scrubs OS_SESSION_SECRET and API keys from the spawned hermes process", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "mso-hermes-env-"));
    const fakeBin = path.join(dir, "hermes");
    const origPath = process.env.PATH ?? "";
    await fs.writeFile(
      fakeBin,
      "#!/bin/sh\nprintf 'S=%s|A=%s|O=%s\\n' \"$OS_SESSION_SECRET\" \"$ANTHROPIC_API_KEY\" \"$OPENAI_API_KEY\"\n",
      { mode: 0o755 },
    );
    vi.stubEnv("HOME", dir);
    vi.stubEnv("PATH", `${dir}${path.delimiter}${origPath}`);
    vi.stubEnv("OS_SESSION_SECRET", "super-secret-session-value-1234567890");
    vi.stubEnv("ANTHROPIC_API_KEY", "sk-ant-secret");
    vi.stubEnv("OPENAI_API_KEY", "sk-openai-secret");
    try {
      const res = await runHermesTurn({ profile: "default", prompt: "ping" });
      expect(res.text).toBe("S=|A=|O=");
    } finally {
      vi.unstubAllEnvs();
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
});
