#!/usr/bin/env node
// Linux, debug binaries. Exercise the real router from a disposable CWD and
// home, with the app source linked in and synthetic release notes only.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { comparable, device, freePort, ready, SECRET, send, session } from "./lib/rust-port-shadow.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const bin = name => join(root,"rust-shell/target/debug",name);
const scratch = mkdtempSync(join(tmpdir(),"mso-history-"));
const home = join(scratch,"home"), assets = join(scratch,"assets");
const other = join(scratch,"different"), file = join(scratch,"docs/CHANGELOG.md");
const env = { PATH: process.env.PATH, HOME: home, LANG: "C.UTF-8", NODE_ENV: "production",
  OS_SESSION_SECRET: SECRET, OS_PUBLIC_ORIGIN: "https://mso.example.com" };
const children = [];
function start(command, args, extra = {}, cwd = scratch) {
  const child = spawn(command, args, {cwd, stdio: ["ignore","ignore","inherit"],env:{...env,...extra}});
  children.push(child);
  return child;
}
async function stop(child) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const exit = once(child,"exit");
  child.kill("SIGTERM");
  await exit;
}
const cases = [];
try {
  assert.equal(process.platform,"linux");
  for (const d of [assets, other, join(other,"docs"), join(scratch,"docs")]) mkdirSync(d);
  symlinkSync(join(root,"app"), join(scratch,"app"), "dir");
  writeFileSync(join(assets,"index.html"),"<!doctype html>");
  writeFileSync(join(other,"docs/CHANGELOG.md"),"different checkout");
  execFileSync(bin("mso-fixture-home"),[home],{stdio:"ignore"});
  const bun = await freePort(), origin = "http://127.0.0.1:" + bun;
  const upstream = start("bun",[join(root,"scripts/server.mjs"),"--hostname","127.0.0.1","--port",String(bun)]);
  await ready(bun,"/api/health");
  async function host(args,cwd) {
    const port = await freePort();
    start(bin("mso-shell-host"),["--api-origin",origin,"--assets",assets,"--port",String(port),"--no-native-session",...args],{},cwd);
    await ready(port,"/healthz");
    return port;
  }
  const proxy = await host([]), native = await host(["--native-changelog"]);
  const mismatch = await host(["--native-changelog"],other);
  const server = await freePort();
  start(bin("mso-server"),[],{ MSO_SERVER_PORT:String(server), MSO_BUN_ORIGIN:origin });
  await ready(server,"/api/health");
  const signed = id => ({Cookie:"__Host-session="+session({device_id:device(id)})});
  const compare = async (name,headers,status,ported,method="GET") => {
    const [a,b,c,d] = await Promise.all([proxy,native,mismatch,server].map(port => send(port,"/api/changelog?ignored=1",{method,headers})));
    assert.equal(a.status,status,name);
    assert.equal(a.headers["x-mso-native-handler"],undefined);
    assert.ok(comparable(a)===comparable(b),name+" cockpit difference");
    assert.ok(comparable(a)===comparable(c),name+" other checkout");
    assert.equal(c.headers["x-mso-native-handler"],undefined);
    assert.equal(b.headers["x-mso-native-handler"],ported?"changelog":undefined,name);
    if (method==="GET") {
      assert.equal(d.status,status,name);
      assert.ok(a.body===d.body,name+" development difference");
      assert.equal(d.headers["x-mso-native-handler"],ported?"changelog":undefined,name);
    }
    cases.push({name,status,ported});
  };
  await compare("missing document",signed(1),200,false);
  writeFileSync(file,"# Notes\n\n- Quotes \" / 🔧 and tab\t");
  for (const id of [1,2,3]) await compare("role "+id,signed(id),200,true);
  await compare("no cookie",{},401,false);
  await compare("forged approval",{"X-MSO-Native-Authorized":"/api/changelog"},401,false);
  await compare("revoked",signed(4),401,false);
  await compare("wrong signature",{Cookie:"session="+session({},SECRET+"-other")},401,false);
  await compare("expired",{Cookie:"session="+session({expires_at:1})},401,false);
  await compare("same origin method",{...signed(1),"Sec-Fetch-Site":"same-origin"},405,false,"POST");
  await compare("cross site method",{...signed(1),"Sec-Fetch-Site":"cross-site"},403,false,"POST");
  writeFileSync(file,"🚀".repeat(20000)+"discarded");
  await compare("UTF-16 limit",signed(1),200,true);
  writeFileSync(file,"A".repeat(39999)+"🚀");
  await compare("split surrogate",signed(2),200,false);
  await stop(upstream);
  for (const p of [native,server]) {
    const reply=await send(p,"/api/changelog",{headers:signed(1)});
    assert.ok(reply.status >= 500 && !reply.headers["x-mso-native-handler"] && reply.body.length < 500);
  }
  console.log(JSON.stringify({cases,unavailableDenied:true},null,2));
} finally {
  await Promise.all(children.map(stop));
  rmSync(scratch,{recursive:true,force:true});
}
