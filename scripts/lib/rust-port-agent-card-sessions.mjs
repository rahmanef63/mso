// Agent-card session-store selectors and unsafe file cases.
import {
  compare, get, head, sessionRecord, writeSession, ROUTE,
} from "./rust-port-agent-card-harness.mjs";
import { mkdirSync, symlinkSync, writeFileSync, chmodSync } from "node:fs";
import { join } from "node:path";

export const ids = [
  "20260102_010203_abcdef01",
  "20260102_010204_abcdef02",
  "20260102_010205_abcdef03",
  "20260102_010206_abcdef04",
  "20260102_010207_abcdef05",
  "20260102_010208_abcdef06",
];
const sessionsDir = home => join(home, ".mso/agent-sessions");

export async function runSessions() {
  const setupSessions = f => {
    writeSession(f.home, ids[0], sessionRecord(ids[0], { cwd: "/tmp/one" }));
    writeSession(f.home, ids[1], sessionRecord(ids[1], {
      name: "Luna!", title: "  Beta   Session  ", updatedAt: "2026-01-03T00:00:00.000Z",
      history: [{ role: "user", text: "hi" }], cwd: "/tmp/two",
    }));
    writeSession(f.home, ids[2], sessionRecord(ids[2], {
      name: "Caf\u00e9", title: "Gamma", updatedAt: "2026-01-02T00:00:00.000Z",
      cwd: "/tmp/Project-X", titleSource: undefined,
    }));
    writeSession(f.home, ids[3], sessionRecord(ids[3], {
      name: "zara", title: "MSO Agent session", titleSource: "default",
      updatedAt: "2026-01-05T00:00:00.000Z",
    }));
    writeSession(f.home, ids[4], sessionRecord(ids[4], {
      source: "mcp", name: "noah", title: "ChatGPT session",
      updatedAt: "2026-01-01T00:00:00.000Z", titleSource: undefined,
    }));
    writeSession(f.home, ids[5], sessionRecord(ids[5], {
      name: "milo", title: "Delta", updatedAt: "2025-12-31T00:00:00.000Z",
    }));
    writeFileSync(join(sessionsDir(f.home), "ignored.json"), "{}");
    writeFileSync(join(sessionsDir(f.home), "20260102_010209_ABCDEF07.json"), "{}");
  };
  await compare(
    port => ({
      OS_A2A_INBOUND_ENABLED: "0",
      OS_A2A_ALLOW_LOOPBACK: "1",
      OS_A2A_LOOPBACK_ORIGIN: `http://127.0.0.1:${port}`,
    }),
    [
      ["latest", get("?session=latest"), 200],
      ["continue", get("?session=continue"), 200],
      ["empty query", get("?session=%20"), 200],
      ["index 1", get("?session=1"), 200],
      ["index 2", get("?session=2"), 200],
      ["index 5", get("?session=5"), 200],
      ["index 6 missing", get("?session=6"), 404],
      ["index 0 missing", get("?session=0"), 404],
      ["exact id", get("?session=" + ids[1]), 200],
      ["dash id", get("?session=-" + ids[1]), 200],
      ["id suffix", get("?session=abcdef02"), 200],
      ["id prefix", get("?session=20260102_010205"), 200],
      ["label", get("?session=milo-alpha-session"), 200],
      ["name", get("?session=@luna"), 200],
      ["normalized name", get("?session=@cafe"), 200],
      ["normalized label", get("?session=cafe-gamma"), 200],
      ["ambiguous name", get("?session=@milo"), 404],
      ["title exact", get("?session=gamma"), 200],
      ["title prefix", get("?session=bet"), 200],
      ["title fuzzy", get("?session=elta"), 200],
      ["cwd leaf", get("?session=project-x"), 200],
      ["cwd path", get("?session=/tmp/two"), 200],
      ["encoded id", get("?session=" + ids[0].replace("2026", "%32%30%32%36")), 200],
      ["first duplicate wins", get("?session=latest&session="), 200],
      ["first empty wins", get("?session=&session=latest"), 200],
      ["missing", get("?session=missing"), 404],
    ],
    { setup: setupSessions },
  );

  const safetyVariants = [
    ["symlink session file", f => {
      mkdirSync(sessionsDir(f.home), { recursive: true, mode: 0o700 });
      const target = join(f.home, "outside-session.json");
      writeFileSync(target, JSON.stringify(sessionRecord(ids[0])), { mode: 0o600 });
      chmodSync(target, 0o600);
      symlinkSync(target, join(sessionsDir(f.home), ids[0] + ".json"));
      return ids[0];
    }],
    ["mode 644 session", f => {
      writeSession(f.home, ids[0], sessionRecord(ids[0]), 0o644);
      return ids[0];
    }],
    ["corrupt session", f => {
      mkdirSync(sessionsDir(f.home), { recursive: true, mode: 0o700 });
      const file = join(sessionsDir(f.home), ids[0] + ".json");
      writeFileSync(file, "{", { mode: 0o600 });
      chmodSync(file, 0o600);
      return ids[0];
    }],
    ["empty session file", f => {
      mkdirSync(sessionsDir(f.home), { recursive: true, mode: 0o700 });
      const file = join(sessionsDir(f.home), ids[0] + ".json");
      writeFileSync(file, "", { mode: 0o600 });
      chmodSync(file, 0o600);
      return ids[0];
    }],
    ["mismatched id", f => {
      writeSession(f.home, ids[0], sessionRecord("20260102_010203_abcdef99"));
      return ids[0];
    }],
    ["directory session", f => {
      mkdirSync(join(sessionsDir(f.home), ids[0] + ".json"), { recursive: true, mode: 0o700 });
      return ids[0];
    }],
  ];
  for (const [name, setup] of safetyVariants) {
    await compare(
      port => ({
        OS_A2A_INBOUND_ENABLED: "0",
        OS_A2A_ALLOW_LOOPBACK: "1",
        OS_A2A_LOOPBACK_ORIGIN: `http://127.0.0.1:${port}`,
      }),
      [[name, get("?session=latest"), 404], [name + " bare card", get(), 200]],
      { setup },
    );
  }

  await compare(
    port => ({
      OS_A2A_INBOUND_ENABLED: "0",
      OS_A2A_ALLOW_LOOPBACK: "1",
      OS_A2A_LOOPBACK_ORIGIN: `http://127.0.0.1:${port}`,
    }),
    [["missing store", get("?session=latest"), 404], ["missing store bare", get(), 200]],
  );

  await compare(
    port => ({
      OS_A2A_INBOUND_ENABLED: "0",
      OS_A2A_ALLOW_LOOPBACK: "1",
      OS_A2A_LOOPBACK_ORIGIN: `http://127.0.0.1:${port}`,
    }),
    [["unsafe file skipped", get("?session=latest"), 200]],
    {
      setup: f => {
        writeSession(f.home, ids[0], sessionRecord(ids[0]));
        mkdirSync(sessionsDir(f.home), { recursive: true, mode: 0o700 });
        symlinkSync(join(sessionsDir(f.home), ids[0] + ".json"),
          join(sessionsDir(f.home), "20260102_010204_abcdef02.json"));
      },
    },
  );

  const customSetup = f => {
    const custom = join(f.home, "custom-sessions");
    mkdirSync(custom, { recursive: true, mode: 0o700 });
    const file = join(custom, ids[0] + ".json");
    writeFileSync(file, JSON.stringify(sessionRecord(ids[0], { title: "Custom Session" })), { mode: 0o600 });
    chmodSync(file, 0o600);
    return custom;
  };
  let customDir;
  await compare(
    port => {
      const env = {
        OS_A2A_INBOUND_ENABLED: "0",
        OS_A2A_ALLOW_LOOPBACK: "1",
        OS_A2A_LOOPBACK_ORIGIN: `http://127.0.0.1:${port}`,
      };
      if (customDir) env.OS_AGENT_SESSIONS_DIR = customDir;
      return env;
    },
    [["custom sessions dir", get("?session=latest"), 200]],
    { setup: f => { customDir = customSetup(f); } },
  );

}
