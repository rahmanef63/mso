// The defect this covers shipped: on a host where `hermes` worked fine in a
// terminal, MSO reported it as not installed. MSO runs as a systemd unit, whose
// PATH is /usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin — and both managed-app
// CLIs install themselves into ~/.local/bin, which is not on it. `which` missed
// them, and detection concluded the app was absent.
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

let home: string;
const realHome = process.env.HOME;

const { resolveCommand, commandExists, runProgram, runProgramBytes } = await import("./runner");

/** A name no real PATH can satisfy, so only the fallback can find it. */
const CLI = "mso-fixture-cli";

beforeEach(async () => {
  home = await fs.mkdtemp(path.join(os.tmpdir(), "mso-runner-"));
  // $HOME, not a mock of node:os — resolveCommand reads the env var first, so
  // redirecting it is both what the code actually honours and what a caller can
  // do. A mocked module binding would not be seen through the ESM import.
  process.env.HOME = home;
});

afterEach(async () => {
  if (realHome === undefined) delete process.env.HOME;
  else process.env.HOME = realHome;
  await fs.rm(home, { recursive: true, force: true });
  vi.restoreAllMocks();
});

async function install(dir: string, name = CLI): Promise<string> {
  const binDir = path.join(home, dir);
  await fs.mkdir(binDir, { recursive: true });
  const file = path.join(binDir, name);
  await fs.writeFile(file, "#!/bin/sh\necho fixture\n");
  await fs.chmod(file, 0o755);
  return file;
}

describe("resolveCommand looks where these CLIs actually install themselves", () => {
  it("finds a CLI in ~/.local/bin that PATH does not carry", async () => {
    const expected = await install(".local/bin");
    expect(await resolveCommand(CLI)).toBe(expected);
  });

  it("also covers ~/.bun/bin", async () => {
    const expected = await install(".bun/bin");
    expect(await resolveCommand(CLI)).toBe(expected);
  });

  it("returns null when the command genuinely is not installed", async () => {
    expect(await resolveCommand(CLI)).toBeNull();
    expect(await commandExists(CLI)).toBe(false);
  });

  it("ignores a match that is present but not executable", async () => {
    // A stray file of the same name must not be reported as an installed CLI —
    // spawning it would fail with EACCES long after detection claimed success.
    const binDir = path.join(home, ".local/bin");
    await fs.mkdir(binDir, { recursive: true });
    await fs.writeFile(path.join(binDir, CLI), "not executable");
    await fs.chmod(path.join(binDir, CLI), 0o644);
    expect(await resolveCommand(CLI)).toBeNull();
  });

  it("still prefers PATH when PATH can answer", async () => {
    // The fallback is a safety net, not a redirect: a command PATH resolves must
    // keep resolving to the PATH copy.
    // Not pinned to a literal: /bin/sh and /usr/bin/sh are both correct depending
    // on whether the distro has merged /usr.
    const resolved = await resolveCommand("sh");
    expect(resolved).toMatch(/^\/(usr\/)?bin\/sh$/);
  });

  it("accepts an absolute path as itself, and rejects one that is absent", async () => {
    const file = await install(".local/bin", "direct");
    expect(await resolveCommand(file)).toBe(file);
    expect(await resolveCommand(path.join(home, "nope", "missing"))).toBeNull();
  });

  it("scrubs OS_SESSION_SECRET and provider API keys from child environments", async () => {
    const script = path.join(home, "dump-env.sh");
    await fs.writeFile(
      script,
      "#!/bin/sh\nprintf 'S=%s|A=%s|O=%s|X=%s\\n' \"$OS_SESSION_SECRET\" \"$ANTHROPIC_API_KEY\" \"$OPENAI_API_KEY\" \"$EXTRA_SAFE\"\n",
      { mode: 0o755 },
    );
    vi.stubEnv("OS_SESSION_SECRET", "top-secret-session-value-1234567890");
    vi.stubEnv("ANTHROPIC_API_KEY", "sk-ant-test-secret");
    vi.stubEnv("OPENAI_API_KEY", "sk-openai-test-secret");
    try {
      const textRes = await runProgram(script, [], 5_000);
      expect(textRes.code).toBe(0);
      expect(textRes.stdout.trim()).toBe("S=|A=|O=|X=");

      const extraRes = await runProgram(script, [], 5_000, { EXTRA_SAFE: "ok" });
      expect(extraRes.code).toBe(0);
      expect(extraRes.stdout.trim()).toBe("S=|A=|O=|X=ok");

      const bytesRes = await runProgramBytes(script, [], 5_000);
      expect(bytesRes.code).toBe(0);
      expect(bytesRes.stdout.toString("utf8").trim()).toBe("S=|A=|O=|X=");
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
