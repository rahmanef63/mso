// Base, legacy, channel-store and schema-error states for the state-pack check.
import { mkdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import {
  CHANNELS, COMPOSIO, authRequests, channelFile, channelRow, channelsStore,
  infraFile, infraStore, legacyChannels, legacyInfraStore, owner, removePath,
  writeChannels, writeInfra, writeOwned,
} from "./rust-port-state-pack-fixtures.mjs";

export function basicStates() {
  const states = [];
  const add = (name, setup, requests) => states.push({ name, setup, requests });

  add("rich", home => {
    writeInfra(home, infraStore());
    writeChannels(home, channelsStore());
  }, [
    ...authRequests(CHANNELS),
    ...authRequests(COMPOSIO, COMPOSIO + "?user=fixture&connection=project"),
    ["GET", COMPOSIO + "?user=fixture&connection=project", owner, 200],
    ["GET", COMPOSIO + "?user=fixture&connection=user", owner, 200],
    ["GET", COMPOSIO + "?user=fixture&connection=org", owner, 200],
    ["GET", COMPOSIO + "?user=fixture&connection=connect", owner, 200],
    ["GET", COMPOSIO + "?user=fixture&connection=alias", owner, 200],
    ["GET", COMPOSIO + "?user=fixture&connection=empty", owner, 200],
    ["GET", COMPOSIO + "?user=fixture&connection=none", owner, 200],
    ["GET", COMPOSIO + "?user=%66ixture&connection=project&extra=1", owner, 200],
    ["GET", COMPOSIO + "?user=%20fixture%20&connection=project", owner, 400],
    ["GET", COMPOSIO + "?user=fixture", owner, 400],
    ["GET", COMPOSIO + "?connection=project", owner, 400],
    ["GET", COMPOSIO, owner, 400],
    ["GET", COMPOSIO + "?user=bad&user=fixture&connection=project", owner, 404],
    ["GET", COMPOSIO + "?user=__proto__&connection=project", owner, 400],
    ["GET", COMPOSIO + "?user=fixture&connection=a%2Fb", owner, 400],
    ["GET", COMPOSIO + "?user=missing&connection=project", owner, 404],
    ["GET", COMPOSIO + "?user=fixture&connection=missing", owner, 404],
  ]);

  add("missing-both", home => {
    removePath(infraFile(home));
    removePath(channelFile(home));
  }, [
    ["GET", CHANNELS, owner, 200],
    ["GET", COMPOSIO + "?user=fixture&connection=project", owner, 404],
    ["GET", COMPOSIO, owner, 400],
  ]);

  add("channels-missing-infra-rich", home => {
    writeInfra(home, infraStore());
    removePath(channelFile(home));
  }, [
    ["GET", CHANNELS, owner, 200],
    ["GET", COMPOSIO + "?user=fixture&connection=connect", owner, 200],
  ]);

  add("legacy-infra", home => {
    writeInfra(home, legacyInfraStore);
    writeChannels(home, legacyChannels());
  }, [
    ["GET", CHANNELS, owner, 200],
    ["GET", COMPOSIO + "?user=legacy&connection=project", owner, 200],
    ["GET", COMPOSIO + "?user=legacy&connection=organization", owner, 200],
    ["GET", COMPOSIO + "?user=legacy&connection=default", owner, 404],
  ]);

  add("legacy-no-providers", home => {
    writeInfra(home, {});
    writeChannels(home, channelsStore());
  }, [
    ["GET", CHANNELS, owner, 200],
    ["GET", COMPOSIO + "?user=legacy&connection=default", owner, 404],
  ]);

  for (const [name, prepare] of [
    ["channels-invalid-json", home => writeOwned(channelFile(home), "{")],
    ["channels-empty", home => writeOwned(channelFile(home), "")],
    ["channels-directory", home => { removePath(channelFile(home)); mkdirSync(channelFile(home)); }],
    ["channels-symlink", home => {
      const target = join(home, ".mso/private/channels-target.json");
      writeOwned(target, JSON.stringify(channelsStore()));
      removePath(channelFile(home));
      symlinkSync(target, channelFile(home));
    }],
    ["channels-mode", home => writeOwned(channelFile(home), JSON.stringify(channelsStore()), 0o644)],
    ["channels-oversize", home => writeOwned(channelFile(home), " ".repeat(1024 * 1024 + 1))],
  ]) {
    add(name, home => {
      writeInfra(home, infraStore());
      prepare(home);
    }, [["GET", CHANNELS, owner, null]]);
  }

  const json = store => JSON.stringify(store);
  const row = overrides => json({ ...channelsStore(), channels: [channelRow(overrides)] });
  const channelCases = [
    ["channels-array", "[]"],
    ["channels-version", json({ ...channelsStore(), version: 2 })],
    ["channels-revision-negative", json({ ...channelsStore(), revision: -1 })],
    ["channels-revision-float", json({ ...channelsStore(), revision: 1.5 })],
    ["channels-not-array", json({ ...channelsStore(), channels: {} })],
    ["channels-duplicate-id", json({ ...channelsStore(), channels: [channelRow(), channelRow()] })],
    ["channels-bad-id", row({ id: "z".repeat(36) })],
    ["channels-bad-provider", row({ provider: "slack" })],
    ["channels-secret-token", row({ token: "x" })],
    ["channels-secret-apikey", row({ apiKey: "x" })],
    ["channels-credential-proto", row({ credential: { user: "__proto__", connection: "tg" } })],
    ["channels-credential-missing", row({ credential: null })],
    ["channels-bad-name", row({ name: "bad\nname" })],
    ["channels-name-leading-newline", row({ name: "\nRow" })],
    ["channels-name-trailing-tab", row({ name: "Row\t" })],
    ["channels-name-padded-length", row({ name: "a" + " ".repeat(120) })],
    ["channels-bad-enabled", row({ enabled: "yes" })],
    ["channels-bad-telegram-target", row({ defaultTarget: "@ab" })],
    ["channels-bad-discord-target", row({ provider: "discord", defaultTarget: "123" })],
    ["channels-bad-workflow", row({ workflowId: "/bad" })],
    ["channels-bad-agent-group", row({ agentGroupId: "bad" })],
    ["channels-missing-created", JSON.stringify({
      ...channelsStore(),
      channels: [(() => { const item = channelRow(); delete item.createdAt; return item; })()],
    })],
    ["channels-bad-binding", row({
      workflowBinding: { owner: "a".repeat(63), nodeId: "n", revision: "b".repeat(64) },
    })],
    ["channels-deep-nesting", row({
      extra: { a: { b: { c: { d: { e: { f: { g: { h: { i: { j: { k: { l: { m: 1 } } } } } } } } } } } } },
    })],
  ];
  for (const [name, raw] of channelCases) {
    add(name, home => {
      writeInfra(home, infraStore());
      writeOwned(channelFile(home), raw);
    }, [["GET", CHANNELS, owner, null]]);
  }
  return states;
}
