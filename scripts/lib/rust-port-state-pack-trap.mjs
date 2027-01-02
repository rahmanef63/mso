// Rust-only fail-closed session, live reload and Bun-trap checks.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import {
  closeSync, constants, fstatSync, mkdirSync, openSync, readFileSync,
  symlinkSync,
} from "node:fs";
import { join } from "node:path";
import { shadowHome } from "./rust-port-home.mjs";
import { snapshot } from "./rust-port-read-check.mjs";
import { device, send } from "./rust-port-shadow.mjs";
import {
  CHANNELS, COMPOSIO, channelsStore, composioConnectKey, infraStore, owner,
  removePath, viewer, writeChannels, writeInfra, writeOwned,
} from "./rust-port-state-pack-fixtures.mjs";

export async function runStatePackTrap(auditLog) {
  const trapHome = shadowHome({ BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0", OS_AUDIT_LOG: auditLog });
  let hits = 0;
  const trap = createServer((_, res) => { hits += 1; res.writeHead(200); res.end(); });
  try {
    await new Promise(resolve => trap.listen(0, "127.0.0.1", resolve));
    const server = await trapHome.start(false, { MSO_BUN_ORIGIN: "http://127.0.0.1:" + trap.address().port });
    const root = trapHome.home;
    const devices = join(root, ".mso/auth-devices.json");
    writeInfra(root, infraStore());
    writeChannels(root, channelsStore());
    const call = async (method, target, headers, status, marker) => {
      const before = snapshot(root);
      const r = await send(server.port, target, { method, headers });
      assert.equal(r.status, status, method + " " + target);
      if (status === 502) {
        assert.equal(r.body, "");
        assert.equal(r.headers["x-mso-native-handler"], undefined);
      } else {
        assert.equal(r.headers["x-mso-native-handler"], marker);
      }
      assert.deepEqual(snapshot(root), before);
      return r;
    };
    const composio = COMPOSIO + "?user=fixture&connection=project";
    await call("GET", CHANNELS, owner, 200, "channels");
    await call("GET", composio, owner, 200, "composio_session");
    await call("GET", CHANNELS, viewer, 403, "channels");
    await call("GET", composio, viewer, 403, "composio_session");

    const fd = openSync(devices, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    let original;
    try {
      const info = fstatSync(fd);
      assert.ok(info.isFile());
      original = readFileSync(fd, "utf8");
    } finally { closeSync(fd); }
    const deviceRows = JSON.parse(original);
    const actor = deviceRows.approved[device(1)];
    const replaceDevices = value => writeOwned(devices, JSON.stringify(value));
    replaceDevices({ ...deviceRows, approved: { [device(1)]: { ...actor, role: "operator" } } });
    await call("GET", CHANNELS, owner, 403, "channels");
    await call("GET", composio, owner, 403, "composio_session");
    replaceDevices({ ...deviceRows, approved: { [device(1)]: { ...actor, role: "future" } } });
    await call("GET", CHANNELS, owner, 403, "channels");
    replaceDevices({
      ...deviceRows,
      approved: { [device(1)]: { ...actor, sessionsRevokedAt: Date.now() + 60_000 } },
    });
    await call("GET", CHANNELS, owner, 403, "channels");
    replaceDevices(deviceRows);

    const changedInfra = infraStore();
    changedInfra.users.fixture.connections.composio.project.values.apiKey = composioConnectKey;
    writeInfra(root, changedInfra);
    const changed = await call("GET", composio, owner, 200, "composio_session");
    assert.equal(JSON.parse(changed.body).keyKind, "connect");
    const changedChannels = channelsStore();
    changedChannels.revision = 9;
    writeChannels(root, changedChannels);
    const channelsReply = await call("GET", CHANNELS, owner, 200, "channels");
    assert.equal(JSON.parse(channelsReply.body).revision, 9);
    writeInfra(root, infraStore());

    for (const damaged of ["{", "[]", JSON.stringify({ ...deviceRows, approved: [] })]) {
      replaceDevices(damaged);
      await call("GET", CHANNELS, owner, 502, null);
      await call("GET", composio, owner, 502, null);
    }
    removePath(devices);
    await call("GET", CHANNELS, owner, 502, null);
    symlinkSync(join(root, ".mso/auth-devices.saved"), devices);
    await call("GET", CHANNELS, owner, 502, null);
    removePath(devices);
    mkdirSync(devices);
    await call("GET", CHANNELS, owner, 502, null);
    removePath(devices);
    writeOwned(devices, original);
    await call("GET", CHANNELS, owner, 200, "channels");
    await call("GET", CHANNELS, { ...owner, Host: "other.example.com" }, 502, null);
    await call("GET", CHANNELS, { ...viewer, "X-MSO-Native-Authorized": CHANNELS }, 403, "channels");
    assert.equal(hits, 0);
    console.log("Fail-closed session, live role/store changes and trap checks passed");
  } finally {
    trap.close();
    await trapHome.close();
  }
}
