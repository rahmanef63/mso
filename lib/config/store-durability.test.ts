import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let root: string;
let file: string;

async function load() {
  vi.resetModules();
  vi.stubEnv("OS_CONFIG_STORE", file);
  vi.stubEnv("OS_MULTIUSER_ROOT", path.join(root, "users"));
  return import("./store");
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "mso-config-durable-"));
  file = path.join(root, "config.json");
});

afterEach(() => {
  vi.unstubAllEnvs();
  fs.rmSync(root, { recursive: true, force: true });
});

describe("config store writes never lose stored credentials", () => {
  it("keeps every provider when keys, OAuth bundles and settings are saved concurrently", async () => {
    const api = await load();
    const store = api.hostCredentialStore();
    const ids = Array.from({ length: 12 }, (_, i) => `provider-${i}`);
    await Promise.all([
      ...ids.map((id) => store.setKey(undefined, id, `key-${id}`)),
      api.writeOAuthBundle("openai-codex", { kind: "oauth", access: "a", refresh: "rotated", expires: 1 }),
      api.upsertCustomProvider("custom-one", { baseUrl: "https://example.test/v1" }),
      api.writeConfig({ tokenSaver: "caveman" }),
    ]);
    const saved = JSON.parse(fs.readFileSync(file, "utf8"));
    expect(Object.keys(saved.keys).sort()).toEqual([...ids].sort());
    expect(saved.oauthTokens["openai-codex"].refresh).toBe("rotated");
    expect(saved.customProviders["custom-one"].baseUrl).toBe("https://example.test/v1");
    expect(saved.tokenSaver).toBe("caveman");
  });

  it.each([["truncated JSON", '{"keys":{"openai":"sk-live'], ["a non-object document", "[]"], ["null", "null"]])(
    "refuses to replace an unreadable store (%s)",
    async (_name, damaged) => {
      const api = await load();
      fs.writeFileSync(file, damaged, { mode: 0o600 });
      await expect(api.writeConfig({ tokenSaver: "off" })).rejects.toThrow(/config store/);
      await expect(api.hostCredentialStore().setKey(undefined, "openai", "new")).rejects.toThrow(/config store/);
      expect(fs.readFileSync(file, "utf8")).toBe(damaged);
      expect(await api.readConfig()).toEqual({});
      // A refused write must not block the next one after the owner repairs the file.
      fs.writeFileSync(file, "{}", { mode: 0o600 });
      await api.hostCredentialStore().setKey(undefined, "openai", "new");
      expect((await api.readConfig()).keys).toEqual({ openai: "new" });
    },
  );

  it("writes owner-only bytes and leaves no staging file behind", async () => {
    const api = await load();
    // A staging file left by an older release must not lend its mode to the new store.
    fs.writeFileSync(`${file}.tmp`, "stale", { mode: 0o644 });
    fs.chmodSync(`${file}.tmp`, 0o644);
    await api.writeConfig({ tokenSaver: "off" });
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
    expect(fs.readdirSync(root).filter((name) => name.endsWith(".tmp"))).toEqual(["config.json.tmp"]);
  });
});
