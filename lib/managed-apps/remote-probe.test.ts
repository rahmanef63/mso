import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("./runner", () => ({ commandExists: vi.fn(), runProgram: vi.fn() }));

import { runRemoteProbe } from "./remote-probe";
import { commandExists, runProgram } from "./runner";

describe("runRemoteProbe", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(commandExists).mockResolvedValue(true);
    vi.mocked(runProgram).mockResolvedValue({ code: 0, stdout: "", stderr: "" });
  });

  it("blocks private literal IPs, DNS-resolved private/loopback/metadata IPs, and shared-cookie origins on https-url mode", async () => {
    const headRequest = vi.fn();
    const priv = await runRemoteProbe({ mode: "https-url", url: "https://127.0.0.1:5678" }, "https://mso.example.test", { headRequest });
    expect(priv.ok).toBe(false);
    expect(priv.summary).toMatch(/Private\/loopback/i);
    expect(headRequest).not.toHaveBeenCalled();

    const sameOrigin = await runRemoteProbe({ mode: "https-url", url: "https://mso.example.test/n8n" }, "https://mso.example.test", { headRequest });
    expect(sameOrigin.ok).toBe(false);
    expect(sameOrigin.summary).toMatch(/cookie/i);
    expect(headRequest).not.toHaveBeenCalled();

    // Hostname resolving to loopback / RFC1918 / link-local metadata / IPv6 loopback / mixed must all be blocked.
    for (const answers of [
      [{ address: "127.0.0.1", family: 4 }],
      [{ address: "10.0.0.5", family: 4 }],
      [{ address: "169.254.169.254", family: 4 }],
      [{ address: "::1", family: 6 }],
      [{ address: "93.184.216.34", family: 4 }, { address: "192.168.1.5", family: 4 }],
    ]) {
      const res = await runRemoteProbe(
        { mode: "https-url", url: "https://rebind.other.test" },
        "https://mso.example.test",
        { resolver: async () => answers, headRequest },
      );
      expect(res.ok, JSON.stringify(answers)).toBe(false);
      expect(res.summary).toMatch(/Private\/loopback/i);
    }
    expect(headRequest).not.toHaveBeenCalled();

    const localSuffix = await runRemoteProbe({ mode: "https-url", url: "https://service.internal" }, "https://mso.example.test", { headRequest });
    expect(localSuffix.ok).toBe(false);
    expect(localSuffix.summary).toMatch(/Private\/loopback/i);
    expect(headRequest).not.toHaveBeenCalled();
  });

  it("recommends new-tab mode when DNS-pinned public HTTPS server sends X-Frame-Options: DENY", async () => {
    const headRequest = vi.fn().mockResolvedValue({
      status: 200,
      headers: new Headers({ "x-frame-options": "DENY" }),
    });
    const result = await runRemoteProbe(
      { mode: "https-url", url: "https://n8n.other.test" },
      "https://mso.example.test",
      {
        resolver: async () => [{ address: "93.184.216.34", family: 4 }],
        headRequest,
      },
    );
    expect(result.ok).toBe(true);
    expect(result.recommendation?.embedMode).toBe("remote");
    expect(headRequest).toHaveBeenCalledTimes(1);
    expect(headRequest.mock.calls[0][0]).toMatchObject({ address: "93.184.216.34", family: 4 });
  });

  it("rejects non-loopback targets and home-escaping dataDir on local-existing mode", async () => {
    const offBox = await runRemoteProbe({ mode: "local-existing", endpoint: "http://192.168.1.99:5678" }, "https://mso.example.test");
    expect(offBox.ok).toBe(false);

    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("ok", { status: 200 })));
    const escaped = await runRemoteProbe({ mode: "local-existing", endpoint: "http://127.0.0.1:5678", dataDir: "/etc/passwd" }, "https://mso.example.test");
    expect(escaped.ok).toBe(false);
    expect(escaped.checks.some((c) => c.label === "Data directory" && c.status === "error")).toBe(true);
  });

  it("validates SSH user/host/key containment and uses -- before destination in ssh argv", async () => {
    const badUser = await runRemoteProbe({ mode: "ssh-tunnel", sshUser: "-oProxyCommand=evil", sshHost: "192.168.1.50", remotePort: 5678, testSsh: true }, "https://mso.example.test");
    expect(badUser.ok).toBe(false);
    expect(runProgram).not.toHaveBeenCalled();

    const badHost = await runRemoteProbe({ mode: "ssh-tunnel", sshUser: "ubuntu", sshHost: "-oProxyCommand=evil", remotePort: 5678 }, "https://mso.example.test");
    expect(badHost.ok).toBe(false);

    const badKey = await runRemoteProbe({ mode: "ssh-tunnel", sshUser: "ubuntu", sshHost: "192.168.1.50", remotePort: 5678, identityFile: "/etc/shadow" }, "https://mso.example.test");
    expect(badKey.ok).toBe(false);

    const good = await runRemoteProbe({ mode: "ssh-tunnel", sshUser: "ubuntu", sshHost: "192.168.1.50", sshPort: 2222, remotePort: 5678, localPort: 15678, testSsh: true }, "https://mso.example.test");
    expect(good.ok).toBe(true);
    expect(good.recommendation?.tunnelCommand).toContain("ssh -N -L 127.0.0.1:15678:127.0.0.1:5678 -p 2222 ubuntu@192.168.1.50");
    expect(runProgram).toHaveBeenCalledWith(
      "ssh",
      expect.arrayContaining(["--", "ubuntu@192.168.1.50", "true"]),
      7_000,
    );
    const sshArgv = vi.mocked(runProgram).mock.calls[0][1];
    expect(sshArgv.slice(-3)).toEqual(["--", "ubuntu@192.168.1.50", "true"]);
  });
});
