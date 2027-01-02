// Directory side effects, Bun fallback and canonical containment.
import assert from "node:assert/strict";
import {
  lstatSync, mkdirSync, rmSync, symlinkSync, writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { freePort } from "./rust-port-shadow.mjs";
import { SECRET } from "./rust-port-shadow.mjs";
import {
  KEY, previewPayload, artifact, ensureDirs, viewer, artifactUrl, hash,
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

  // Canonical root containment: a symlinked cache directory that escapes the
  // ArtCraft root is refused without Bun.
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
    const port = await freePort();
    const rust = await startServer("rust", escape, port, false);
    const reply = await request(port, ["GET", artifactUrl(), viewer]);
    assert.equal(reply.status, 400);
    assert.equal(reply.handler, "artcraft");
    assert.equal(JSON.parse(Buffer.from(reply.body, "base64").toString()).error,
      "Artifact resolved outside cache directory");
    await stop(rust);
  } finally {
    escape.close();
  }
}
