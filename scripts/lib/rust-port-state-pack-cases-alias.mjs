// Shared-alias, legacy-convex and integration-file states for the state-pack check.
import { mkdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import {
  CHANNELS, COMPOSIO, baseState, channelsStore, composioConnection as conn,
  composioProjectKey, infraFile, owner, removePath, writeChannels, writeOwned,
} from "./rust-port-state-pack-fixtures.mjs";

export function aliasStates() {
  const states = [];
  const add = (name, setup, requests) => states.push({ name, setup, requests });
  const j = JSON.stringify;
  const composioRequest = ["GET", COMPOSIO + "?user=fixture&connection=", owner, 409];

  add("infra-alias-cycle", home => {
    const connections = {
      a: conn({ id: "a", uid: "conn-a", values: {}, sharedFrom: { user: "fixture", connection: "b", provider: "composio" } }),
      b: conn({ id: "b", uid: "conn-b", values: {}, sharedFrom: { user: "fixture", connection: "a", provider: "composio" } }),
    };
    writeOwned(infraFile(home), j(baseState({ composio: connections })));
    writeChannels(home, channelsStore());
  }, [
    ["GET", composioRequest[1] + "a", owner, 409],
    ["GET", CHANNELS, owner, null],
  ]);

  add("infra-alias-missing-backing", home => {
    const missing = conn({
      id: "missing", uid: "conn-missing", values: {},
      sharedFrom: { user: "fixture", connection: "absent", provider: "composio" },
    });
    writeOwned(infraFile(home), j(baseState({ composio: { missing } })));
    writeChannels(home, channelsStore());
  }, [
    ["GET", composioRequest[1] + "missing", owner, 409],
    ["GET", CHANNELS, owner, null],
  ]);

  add("infra-alias-depth", home => {
    const connections = {};
    for (let index = 0; index < 10; index += 1) {
      const id = "c" + index;
      connections[id] = index === 9
        ? conn({ id, uid: "conn-" + id, values: { apiKey: composioProjectKey } })
        : conn({
          id, uid: "conn-" + id, values: {},
          sharedFrom: { user: "fixture", connection: "c" + (index + 1), provider: "composio" },
        });
    }
    writeOwned(infraFile(home), j(baseState({ composio: connections })));
    writeChannels(home, channelsStore());
  }, [
    ["GET", composioRequest[1] + "c0", owner, 409],
    ["GET", CHANNELS, owner, null],
  ]);

  add("infra-convex-legacy-direct", home => {
    const old = {
      id: "old", uid: "convex-1", label: "Old Convex", provider: "convex-cloud",
      source: "direct", authMethod: "direct", scope: "self-hosted", revision: 1,
      values: { apiUrl: "https://convex.example.test", adminKey: "synthetic-admin-key-123456" },
      createdAt: 0, updatedAt: 0,
    };
    writeOwned(infraFile(home), j(baseState({
      composio: { project: conn() },
      "convex-cloud": { old },
    }, { defaults: { composio: "project", "convex-cloud": "old" } })));
    writeChannels(home, channelsStore());
  }, [
    ["GET", COMPOSIO + "?user=fixture&connection=project", owner, 200],
    ["GET", CHANNELS, owner, null],
  ]);

  for (const [name, prepare] of [
    ["infra-directory", home => { removePath(infraFile(home)); mkdirSync(infraFile(home)); }],
    ["infra-symlink", home => {
      const target = join(home, ".mso/private/infra-target.json");
      writeOwned(target, j(baseState({ composio: { project: conn() } })));
      removePath(infraFile(home));
      symlinkSync(target, infraFile(home));
    }],
    ["infra-mode", home => writeOwned(infraFile(home), j(baseState({ composio: { project: conn() } })), 0o644)],
    ["infra-oversize", home => writeOwned(infraFile(home), " ".repeat(1024 * 1024 + 1))],
  ]) {
    add(name, home => {
      prepare(home);
      writeChannels(home, channelsStore());
    }, [
      ["GET", COMPOSIO + "?user=fixture&connection=project", owner, null],
      ["GET", CHANNELS, owner, null],
    ]);
  }
  return states;
}
