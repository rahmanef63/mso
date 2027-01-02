// Directory side effects, Bun fallback and canonical containment.
import assert from "node:assert/strict";
import {
  lstatSync, mkdirSync, rmSync, symlinkSync, writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { freePort } from "./rust-port-shadow.mjs";
import { SECRET } from "./rust-port-shadow.mjs";
import {
  KEY, previewPayload, artifact, ensureDirs, scopeDir, viewer, artifactUrl, hash,
} from "./rust-port-artcraft-fixtures.mjs";
import {
  CATALOG, JOBS, newHome, startServer, stop, request, listing,
} from "./rust-port-artcraft-harness.mjs";
import { view } from "./rust-port-artcraft-view.mjs";

export async function runEdgeChecks() {
  // Missing directories are created by jobs reads, not by catalog or artifact reads.
  const pathExists = path => {
    try { lstatSync(path); return true; } catch { return false; }
  };
  const makeDirHome = () => {
    const f = newHome();
    // ArtCraft root intentionally absent; mso-fixture-home only creates .mso store files.
    rmSync(f.artcraft, { recursive: true, force: true });
    return f;
  };
  const a = makeDirHome(), b = makeDirHome();
  try {
    const portA = await freePort(), portB = await freePort();
    const bunA = await startServer("bun", a, portA, false);
    const rustB = await startServer("rust", b, portB, false);
    const replyA = await request(portA, ["GET", JOBS, viewer]);
    const replyB = await request(portB, ["GET", JOBS, viewer]);
    assert.equal(replyA.status, 200);
    assert.equal(replyB.status, 200);
    assert.deepEqual(listing(b.artcraft), listing(a.artcraft), "created ArtCraft directories and modes");
    await stop(bunA);
    await stop(rustB);
    const c = makeDirHome(), d = makeDirHome();
    try {
      const portC = await freePort(), portD = await freePort();
      const bunC = await startServer("bun", c, portC, false);
      const rustD = await startServer("rust", d, portD, false);
      assert.equal((await request(portC, ["GET", CATALOG, viewer])).status, 200);
      assert.equal((await request(portD, ["GET", CATALOG, viewer])).status, 200);
      assert.equal(pathExists(c.artcraft), false, "Bun catalog must not create root");
      assert.equal(pathExists(d.artcraft), false, "Rust catalog must not create root");
      await stop(bunC);
      await stop(rustD);
    } finally { c.close(); d.close(); }
  } finally { a.close(); b.close(); }

  // Uncertain sessions and JS-specific JSON delegate to Bun, then fail closed offline.
  const fallback = newHome();
  try {
    ensureDirs(fallback);
    writeFileSync(join(fallback.artcraft, "state/install-state.json"), JSON.stringify({
      apps: { photocraft: { appId: "photocraft", note: "\ud800" } },
    }));
    const portBun = await freePort();
    const bun = await startServer("bun", fallback, portBun, false);
    const bunBaseline = view(await request(portBun, ["GET", CATALOG, viewer]));
    const origin = `http://127.0.0.1:${portBun}`;

    const portWrong = await freePort();
    const wrong = await startServer("rust", fallback, portWrong, false, {
      MSO_BUN_ORIGIN: origin, OS_SESSION_SECRET: SECRET + "-different",
    });
    const wrongReply = await request(portWrong, ["GET", CATALOG, viewer]);
    assert.equal(wrongReply.handler, null, "session fallback must not carry the native marker");
    assert.deepEqual(view(wrongReply), bunBaseline, "session fallback response matches Bun");
    await stop(wrong);

    const portState = await freePort();
    const stateProxy = await startServer("rust", fallback, portState, false, {
      MSO_BUN_ORIGIN: origin,
    });
    const stateReply = await request(portState, ["GET", CATALOG, viewer]);
    assert.equal(stateReply.handler, null, "state fallback must not carry the native marker");
    assert.deepEqual(view(stateReply), bunBaseline, "state fallback response matches Bun");
    await stop(stateProxy);
    await stop(bun);

    const portOfflineWrong = await freePort();
    const offlineWrong = await startServer("rust", fallback, portOfflineWrong, false, {
      MSO_BUN_ORIGIN: "http://127.0.0.1:1", OS_SESSION_SECRET: SECRET + "-different",
    });
    const refusedWrong = await request(portOfflineWrong, ["GET", CATALOG, viewer]);
    assert.equal(refusedWrong.status, 502);
    assert.equal(refusedWrong.handler, null);
    assert.equal(refusedWrong.body, "");
    await stop(offlineWrong);

    const portOfflineState = await freePort();
    const offlineState = await startServer("rust", fallback, portOfflineState, false, {
      MSO_BUN_ORIGIN: "http://127.0.0.1:1",
    });
    const refusedState = await request(portOfflineState, ["GET", CATALOG, viewer]);
    assert.equal(refusedState.status, 502);
    assert.equal(refusedState.handler, null);
    assert.equal(refusedState.body, "");
    await stop(offlineState);
  } finally {
    fallback.close();
  }

  // A lone-surrogate preview manifest is parsed natively and matches Bun. A
  // manifest nested past the native parser depth uses the pre-validated loopback
  // fallback while Bun is healthy and fails closed offline.
  const surrogate = newHome();
  try {
    ensureDirs(surrogate);
    const key = "3".repeat(32);
    const dir = scopeDir(surrogate, "default-tenant", "default-project", key);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    writeFileSync(join(dir, "out.svg"), "<svg/>", { mode: 0o600 });
    writeFileSync(join(dir, "preview.json"),
      `{"cacheKey":"${key}","tenantId":"default-tenant","projectId":"default-project","artifacts":[{"fileName":"out.svg","mimeType":"image/svg+xml"}],"label":"\\ud83d"}`,
      { mode: 0o600 });
    const deepKey = "4".repeat(32);
    const deepDir = scopeDir(surrogate, "default-tenant", "default-project", deepKey);
    mkdirSync(deepDir, { recursive: true, mode: 0o700 });
    writeFileSync(join(deepDir, "out.svg"), "<svg/>", { mode: 0o600 });
    const deep = "[".repeat(520) + "]".repeat(520);
    writeFileSync(join(deepDir, "preview.json"),
      `{"cacheKey":"${deepKey}","tenantId":"default-tenant","projectId":"default-project","artifacts":[{"fileName":"out.svg","mimeType":"image/svg+xml"}],"deep":${deep}}`,
      { mode: 0o600 });
    const url = artifactUrl(key, "out.svg");
    const deepUrl = artifactUrl(deepKey, "out.svg");
    const portBun = await freePort();
    const bun = await startServer("bun", surrogate, portBun, false);
    const bunReply = view(await request(portBun, ["GET", url, viewer]));
    const bunDeep = view(await request(portBun, ["GET", deepUrl, viewer]));
    assert.equal(bunReply.status, 200);
    assert.equal(bunDeep.status, 200);
    const portRust = await freePort();
    const rust = await startServer("rust", surrogate, portRust, false, {
      MSO_BUN_ORIGIN: `http://127.0.0.1:${portBun}`,
    });
    const rustReply = await request(portRust, ["GET", url, viewer]);
    assert.equal(rustReply.handler, "artcraft", "lone-surrogate preview stays native");
    assert.deepEqual({ ...view(rustReply), handler: bunReply.handler }, bunReply,
      "native preview response matches Bun");
    const rustDeep = await request(portRust, ["GET", deepUrl, viewer]);
    assert.equal(rustDeep.handler, null, "deep manifest fallback must not carry the native marker");
    assert.deepEqual(view(rustDeep), bunDeep, "deep manifest fallback response matches Bun");
    await stop(rust);
    await stop(bun);
    const offlinePort = await freePort();
    const offline = await startServer("rust", surrogate, offlinePort, false, {
      MSO_BUN_ORIGIN: "http://127.0.0.1:1",
    });
    const refused = await request(offlinePort, ["GET", deepUrl, viewer]);
    assert.equal(refused.status, 502);
    assert.equal(refused.handler, null);
    assert.equal(refused.body, "");
    await stop(offline);
  } finally {
    surrogate.close();
  }

  // Canonical root containment: a symlinked cache directory that escapes the
  // ArtCraft root is refused without Bun, including when its manifest would use
  // the pre-validated fallback branch.
  const escape = newHome();
  try {
    ensureDirs(escape);
    const outside = join(escape.scratch, "outside-cache");
    mkdirSync(outside, { recursive: true, mode: 0o700 });
    writeFileSync(join(outside, "out.svg"), "<svg/>");
    writeFileSync(join(outside, "preview.json"),
      JSON.stringify(previewPayload(KEY, [artifact("out.svg")])));
    const tenantHash = hash("default-tenant");
    const projectHash = hash("default-project");
    const realProject = join(escape.artcraft, "cache", tenantHash, projectHash);
    mkdirSync(realProject, { recursive: true, mode: 0o700 });
    symlinkSync(outside, join(realProject, KEY));
    const outsideDeep = join(escape.scratch, "outside-deep");
    mkdirSync(outsideDeep, { recursive: true, mode: 0o700 });
    writeFileSync(join(outsideDeep, "out.svg"), "<svg/>");
    const deepKey = "5".repeat(32);
    const deep = "[".repeat(520) + "]".repeat(520);
    writeFileSync(join(outsideDeep, "preview.json"),
      `{"cacheKey":"${deepKey}","tenantId":"default-tenant","projectId":"default-project","artifacts":[{"fileName":"out.svg","mimeType":"image/svg+xml"}],"deep":${deep}}`);
    symlinkSync(outsideDeep, join(realProject, deepKey));
    const port = await freePort();
    const rust = await startServer("rust", escape, port, false);
    for (const target of [artifactUrl(), artifactUrl(deepKey, "out.svg")]) {
      const reply = await request(port, ["GET", target, viewer]);
      assert.equal(reply.status, 400);
      assert.equal(reply.handler, "artcraft");
      assert.equal(JSON.parse(Buffer.from(reply.body, "base64").toString()).error,
        "Artifact resolved outside cache directory");
    }
    await stop(rust);
  } finally {
    escape.close();
  }
}
