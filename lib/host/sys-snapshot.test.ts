import { describe, expect, it } from "vitest";
import { collectSystemSnapshot, detectHostEnvironment, redactProcessArgs } from "./sys-snapshot";

describe("collectSystemSnapshot", () => {
  it("returns a complete read-only snapshot with real host metadata", async () => {
    const env = detectHostEnvironment();
    const snap = await collectSystemSnapshot();
    expect(snap.host.hostname.length).toBeGreaterThan(0);
    expect(snap.host.platform).toBe(process.platform);
    expect(snap.host.arch.length).toBeGreaterThan(0);
    expect(snap.host.release.length).toBeGreaterThan(0);
    expect(snap.host.os.length).toBeGreaterThan(0);
    expect(snap.host.environment).toBe(env.environment);
    expect(snap.host.is_wsl).toBe(env.isWsl);
    expect(snap.host.wsl_distro).toBe(env.wslDistro);
    expect(snap.host.scope_note).toContain(env.isWsl ? "WSL" : "local host");
    expect(snap.host.uptime_seconds).toBeGreaterThan(0);
    expect(snap.cpu.model.length).toBeGreaterThan(0);
    expect(snap.cpu.logical_cores).toBeGreaterThan(0);
    expect(snap.cpu.usage_percent).toBeGreaterThanOrEqual(0);
    expect(snap.cpu.usage_percent).toBeLessThanOrEqual(100);
    for (const load of [snap.cpu.load_avg_1m, snap.cpu.load_avg_5m, snap.cpu.load_avg_15m]) {
      expect(load === null || load >= 0).toBe(true);
    }
    expect(snap.memory.total_bytes).toBeGreaterThan(0);
    expect(snap.memory.used_bytes).toBeGreaterThanOrEqual(0);
    expect(snap.memory.available_bytes).toBeGreaterThanOrEqual(0);
    expect(snap.memory.used_bytes + snap.memory.available_bytes).toBe(snap.memory.total_bytes);
    expect(snap.memory.used_percent === null || (snap.memory.used_percent >= 0 && snap.memory.used_percent <= 100)).toBe(true);
    expect(Array.isArray(snap.disks)).toBe(true);
    for (const disk of snap.disks) {
      expect(disk.mount.length).toBeGreaterThan(0);
      expect(disk.total_bytes).toBeGreaterThan(0);
      expect(disk.used_bytes).toBeLessThanOrEqual(disk.total_bytes);
      expect(disk.used_percent).toBeGreaterThanOrEqual(0);
      expect(disk.used_percent).toBeLessThanOrEqual(100);
    }
    expect(typeof snap.gpu.available).toBe("boolean");
    expect(Array.isArray(snap.gpu.devices)).toBe(true);
    for (const device of snap.gpu.devices) expect(device.name.length).toBeGreaterThan(0);
    expect(Array.isArray(snap.warnings)).toBe(true);
    for (const warning of snap.warnings) expect(warning.length).toBeGreaterThan(0);
  });

  it("reports top processes with redacted commands and respects top_n", async () => {
    const snap = await collectSystemSnapshot({ detail: "summary" });
    expect(snap.top_cpu_processes.length).toBeLessThanOrEqual(5);
    expect(snap.top_memory_processes.length).toBeLessThanOrEqual(5);
    expect(snap.top_cpu_processes.length).toBeGreaterThan(0);
    for (const proc of [...snap.top_cpu_processes, ...snap.top_memory_processes]) {
      expect(proc.pid).toBeGreaterThan(0);
      expect(typeof proc.command).toBe("string");
      expect(proc.cpu_percent).toBeGreaterThanOrEqual(0);
      expect(proc.memory_kb).toBeGreaterThanOrEqual(0);
      expect(proc.memory_percent === null || proc.memory_percent >= 0).toBe(true);
      expect(proc.command).not.toMatch(/--token\s+(?!\[REDACTED\])/);
    }
    const cpuOrder = snap.top_cpu_processes.map((p) => p.cpu_percent);
    expect([...cpuOrder].sort((a, b) => b - a)).toEqual(cpuOrder);
    const memOrder = snap.top_memory_processes.map((p) => p.memory_kb);
    expect([...memOrder].sort((a, b) => b - a)).toEqual(memOrder);
    const full = await collectSystemSnapshot({ detail: "full" });
    expect(full.top_cpu_processes.length).toBeLessThanOrEqual(15);
    const limited = await collectSystemSnapshot({ top_n: 2 });
    expect(limited.top_cpu_processes.length).toBeLessThanOrEqual(2);
    expect(limited.top_memory_processes.length).toBeLessThanOrEqual(2);
  });

  it("distinguishes null from zero for unavailable values", async () => {
    const snap = await collectSystemSnapshot();
    if (snap.swap === null) {
      expect(snap.swap).toBeNull();
    } else {
      expect(snap.swap.used_bytes + snap.swap.free_bytes).toBe(snap.swap.total_bytes);
      if (snap.swap.total_bytes === 0) expect(snap.swap.used_percent).toBeNull();
      else expect(typeof snap.swap.used_percent).toBe("number");
    }
    if (snap.gpu.available === false) expect(snap.gpu.devices).toEqual([]);
    if (process.platform === "win32") expect(snap.cpu.load_avg_1m).toBeNull();
    else expect(typeof snap.cpu.load_avg_1m).toBe("number");
    if (snap.memory.total_bytes === 0) expect(snap.memory.used_percent).toBeNull();
  });

  it("rejects mismatched targets with TARGET_UNAVAILABLE and accepts local plus environment", async () => {
    const env = detectHostEnvironment();
    await expect(collectSystemSnapshot({ target: "windows" })).rejects.toMatchObject({ code: "TARGET_UNAVAILABLE" });
    await expect(collectSystemSnapshot({ target: "vps" })).rejects.toMatchObject({ code: "TARGET_UNAVAILABLE" });
    const error = await collectSystemSnapshot({ target: "windows" }).then(
      () => { throw new Error("expected target rejection"); },
      (e: Error & { code?: string; environment?: string }) => e,
    );
    expect(error.message).toContain("windows");
    expect(error.message).toContain(env.environment);
    if (env.environment === "wsl") expect(error.message).toMatch(/WSL.*Windows host/i);
    await expect(collectSystemSnapshot({ target: "local" })).resolves.toMatchObject({ host: { environment: env.environment } });
    await expect(collectSystemSnapshot({ target: env.environment })).resolves.toMatchObject({ host: { environment: env.environment } });
  });
});

describe("redactProcessArgs", () => {
  it("redacts CLI flags, env secrets, bearer tokens and URL credentials", () => {
    const flags = redactProcessArgs("node server.js --token super-secret --password=hunter2 --api-key key123 --port 3000");
    expect(flags).not.toContain("super-secret");
    expect(flags).not.toContain("hunter2");
    expect(flags).not.toContain("key123");
    expect(flags).toContain("--token [REDACTED]");
    expect(flags).toContain("--password=[REDACTED]");
    expect(flags).toContain("--port 3000");
    expect(flags).toContain("node server.js");
    const env = redactProcessArgs("API_KEY=abc123 GITHUB_TOKEN=tok999 NODE_ENV=production curl https://user:pass@example.com -H 'Authorization: Bearer bearer-secret'");
    expect(env).not.toContain("abc123");
    expect(env).not.toContain("tok999");
    expect(env).not.toContain("user:pass");
    expect(env).not.toContain("bearer-secret");
    expect(env).toContain("API_KEY=[REDACTED]");
    expect(env).toContain("GITHUB_TOKEN=[REDACTED]");
    expect(env).toContain("NODE_ENV=production");
    expect(env).toContain("https://[REDACTED]@example.com");
    expect(env).toContain("Bearer [REDACTED]");
    expect(redactProcessArgs("")).toBe("");
  });
});
