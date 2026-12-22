import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

let root: string, home: string;
const DEAD = "http://127.0.0.1:9";
const env = (extra: Record<string, string>) => ({ ...process.env, HOME: home, NO_COLOR: "1", MSO_ENV: path.join(root, "none"), MSO_JAR: path.join(home, "jars/j.jar"), ...extra });
const mso = (args: string[], extra: Record<string, string> = {}) => spawnSync("bash", ["bin/mso", ...args], { encoding: "utf8", input: "", env: env({ MSO_BASE: DEAD, MSO_PASSWORD: "x", ...extra }) });
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "mso-cli-errors-")); home = path.join(root, "home");
  fs.mkdirSync(path.join(home, "jars"), { recursive: true, mode: 0o700 }); fs.chmodSync(path.join(home, "jars"), 0o700);
  fs.writeFileSync(path.join(home, "jars/j.jar"), "cookie", { mode: 0o600 });
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

describe("CLI failure and quoting contract", () => {
  it("names the cause and the next command when a cached session meets a stopped server", () => {
    const result = mso(["ls"]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(`not reachable at ${DEAD}`);
    expect(result.stderr).toContain("mso web");
  });

  it("doctor treats a login password with quotes as data, not shell", () => {
    const planted = path.join(root, "planted");
    const result = mso(["doctor"], { MSO_PASSWORD: `it's $(touch ${planted}) '; touch ${planted}; '` });
    expect(result.stdout).toMatch(/ok +login password/);
    expect(fs.existsSync(planted)).toBe(false);
  });

  it("--help never evaluates the verb and works for heartbeat", () => {
    const planted = path.join(root, "planted");
    mso([`x}$(touch ${planted})`, "--help"]);
    expect(fs.existsSync(planted)).toBe(false);
    const help = mso(["heartbeat", "--help"], { MSO_BASE: "" });
    expect([help.status, help.stdout]).toEqual([0, "usage: mso heartbeat [once|install-cron|remove-cron]\n"]);
  });

  it("uploads names with curl metacharacters and never reads a file named by dest", async () => {
    let body = "";
    const server = http.createServer((req, res) => { req.on("data", (d) => { body += d; }); req.on("end", () => res.end("{}")); });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    const secret = path.join(root, "secret"); fs.writeFileSync(secret, "TOPSECRET");
    const file = path.join(root, 'a;type=x,"b\\c.txt'); fs.writeFileSync(file, "PAYLOAD");
    try {
      const code = await new Promise((done) => spawn("bash", ["bin/mso", "upload", file, `<${secret}`], {
        env: env({ MSO_BASE: `http://127.0.0.1:${(server.address() as AddressInfo).port}` }), stdio: "ignore",
      }).on("close", done));
      expect(code).toBe(0);
    } finally { server.close(); }
    expect(body).toContain("PAYLOAD");
    expect(body).toContain(`<${secret}`);
    expect(body).not.toContain("TOPSECRET");
  });
});
