import { afterAll, describe, expect, it } from "vitest";
import { runningUnderBun, spawnNodeHostPty, stopPtyNodeHost } from "./pty-node-host";

async function until(cond: () => boolean, ms: number): Promise<void> {
  const deadline = Date.now() + ms;
  while (!cond() && Date.now() < deadline) await new Promise((r) => setTimeout(r, 25));
}

describe("pty node host", () => {
  afterAll(() => stopPtyNodeHost());

  it("uses the node host only under Bun", () => {
    expect(runningUnderBun({ bun: "1.4.2" })).toBe(true);
    expect(runningUnderBun({})).toBe(false);
  });

  it("keeps a shell open, runs a command, and honors Ctrl-C", async () => {
    const pty = spawnNodeHostPty("/bin/bash", ["--noprofile", "--norc", "-i"], {
      name: "xterm-256color", cols: 80, rows: 24, cwd: process.cwd(), env: { ...process.env, TERM: "xterm-256color" },
    });
    let out = "";
    let exit: number | null = null;
    pty.onData((chunk) => { out += chunk; });
    pty.onExit((event) => { exit = event.exitCode; });

    pty.write("echo pty-host-$((20+22))\n");
    await until(() => out.includes("pty-host-42"), 8000);
    expect(out).toContain("pty-host-42");

    pty.write("sleep 30\n");
    await until(() => out.includes("sleep 30"), 2000);
    pty.write("\x03");
    pty.write("echo interrupted-ok\n");
    await until(() => out.includes("interrupted-ok"), 3000);
    expect(out).toContain("interrupted-ok");

    pty.kill();
    await until(() => exit !== null, 4000);
    expect(exit).not.toBeNull();
  }, 20_000);

  // An OOM kill reports a signal, not an exit code. Treating that host as alive made
  // every later terminal fail until mso.service was restarted.
  it("survives losing the host to a signal and starts a new one", async () => {
    const open = () => spawnNodeHostPty("/bin/bash", ["--noprofile", "--norc", "-i"], {
      cols: 80, rows: 24, cwd: process.cwd(), env: { ...process.env, TERM: "xterm-256color" },
    });
    const first = open();
    let ready = "";
    let exit: number | null = null;
    first.onData((chunk) => { ready += chunk; });
    first.onExit((event) => { exit = event.exitCode; });
    first.write("echo up-$((1+1))\n");
    await until(() => ready.includes("up-2"), 8000);

    const host = (globalThis as { __osPtyNodeHost?: { proc: { pid?: number } } }).__osPtyNodeHost;
    process.kill(host!.proc.pid!, "SIGKILL");
    for (let i = 0; i < 20 && exit === null; i += 1) {
      first.write("x");
      await new Promise((r) => setTimeout(r, 5));
    }
    await until(() => exit !== null, 4000);
    expect(exit).toBe(1);
    first.write("late");
    first.resize(90, 20);

    const second = open();
    let out = "";
    second.onData((chunk) => { out += chunk; });
    second.write("echo again-$((20+22))\n");
    await until(() => out.includes("again-42"), 8000);
    expect(out).toContain("again-42");
    second.kill();
  }, 20_000);
});
