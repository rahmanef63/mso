import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";
import { createServer } from "node:http";
import { Readable, Writable } from "node:stream";
import { createAgentBrowserSession } from "../claude-skills/mso-camoufox/scripts/agent-session.mjs";
import { serveAgentStream } from "./mso-browser-local.mjs";

function sink() {
  const records = [];
  const stream = new Writable({ write(line, _, done) { records.push(JSON.parse(line)); done(); } });
  return { stream, records };
}
test("stdio recovers after an oversized record; cannot invoke operator actions through the input", async () => {
  const calls = [];
  const receive = sink();
  await serveAgentStream({
    run: async (c) => { calls.push(c); return { ok: c.op === "list" }; },
  }, Readable.from(["x".repeat(9000), "x".repeat(9000), '\n{"op":"list"}\n{"op":"resume"}']), receive.stream);
  assert.deepEqual(calls, [{ op: "list" }, { op: "resume" }]);
  assert.deepEqual(receive.records.map(r => r.ok), [false,true,false]);
});
test("stdio persists a receipt once; completed file is not rewritten on duplicate", async () => {
  const receive = sink(), id = "sample", bytes = Buffer.from("demo"); let saves = 0;
  const session = {
    run: async () => ({ ok:true, artifact:{ id, bytes:bytes.length } }),
    operator: { hasArtifact: () => true, readArtifact: () => bytes },
  };
  await serveAgentStream(session, Readable.from(["{}\n{}\n"]), receive.stream, async (k, b) => {
    ++saves; assert.equal(k,id); assert.deepEqual(b,bytes);
  });
  assert.equal(saves,1);
  assert.deepEqual(receive.records.map(r => r.stored), [true,true]);
});
test("revocation during storage suppresses the receipt, bytes and filename on agent stdout", async () => {
  const receive = sink(); let active = true;
  await serveAgentStream({
    run: async () => ({ ok:true, artifact:{ id:"private-receipt",bytes:7 } }),
    operator: { hasArtifact:() => active, readArtifact:() => Buffer.from("fixture") },
  }, Readable.from(["{}\n"]), receive.stream, async () => { active=false; });
  assert.deepEqual(receive.records, [{ ok:false,error:"lease_ended",outcome:"applied" }]);
});

// Exercise real HTTP forwarding on loopback with a Playwright transport double.
class Context extends EventEmitter {
  async route(glob, handler){this.handler=handler;}
  async routeWebSocket(glob, handler){this.sockets=handler;}
  async close(){this.emit("close");}
  async newPage() {
    const context=this, p=new EventEmitter(); const frame={page:()=>p,url:()=>p.address};
    Object.assign(p, {
      address:"about:blank", mainFrame:()=>frame, frames:()=>[frame], url:()=>p.address,
      title:async()=>"Fixture", close:async()=>p.emit("close"),
      locator:(s)=>({count:async()=>0,evaluate:async()=>"",evaluateAll:async()=>"Fixture ready"}),
      async goto(url) {
        p.address=url; p.emit("framenavigated",frame); let result;
        await context.handler({
          request:()=>({url:()=>url,method:()=>"GET",frame:()=>frame,allHeaders:async()=>({cookie:"DUMMY"})}),
          fulfill:async (r)=>{result=r;context.last=r;}, abort:async()=>{result=null;},
        });
        return {ok:()=>Boolean(result && result.status===200)};
      },
    }); return p;
  }
}
test("origin-bound fetch refuses redirects, spontaneous downloads and oversized files; sends no cookies", async (t) => {
  let next=0; const seen=[];
  const server=createServer((req,res)=>{
    seen.push([req.url,req.headers.cookie,req.headers.authorization]);
    if(req.url==="/next") ++next;
    if(req.url==="/redirect") {res.writeHead(302,{Location:"/next"}); return res.end();}
    if(req.url==="/large") {res.writeHead(200,{"content-length":20*1024*1024}); res.flushHeaders(); return;}
    if(req.url==="/spontaneous") {res.writeHead(200,{"content-disposition":"attachment; filename=test.bin"}); return res.end("demo");}
    res.writeHead(200,{"content-type":"text/html","set-cookie":"fixture=disabled", "x-private-fixture":"omitted"});
    res.end("<b>Fixture ready</b>");
  });
  server.listen(0,"127.0.0.1"); await once(server,"listening");
  const origin="http://127.0.0.1:"+server.address().port, ctx=new Context();
  t.after(()=>{server.closeAllConnections();return new Promise((resolve)=>server.close(resolve));});
  const s=await createAgentBrowserSession({browser:{newContext:async()=>ctx},origins:[origin],controls:{}});
  try {
    assert.equal((await s.run({op:"open",url:origin+"/page"})).ok,true);
    assert.equal(ctx.last.headers["set-cookie"],undefined);assert.equal(ctx.last.headers["x-private-fixture"],undefined);
    assert.equal(ctx.last.body.toString(),"<b>Fixture ready</b>");
    for(const path of ["/redirect","/large","/spontaneous"]) {
      assert.deepEqual(await s.run({op:"open",url:origin+path}),{ok:false,error:"unavailable_page",outcome:"not_started"});
    }
    assert.equal(next,0);assert.ok(seen.every(([,c,a])=>c===undefined&&a===undefined));
    assert.equal((await s.run({op:"open",url:"file:///not-a-target"})).error,"outside_scope");
  } finally {await s.operator.close();}
});
test("a failed concurrent visibility probe disposes its successfully acquired element handle", async () => {
  const ctx = new Context(), getPage = ctx.newPage.bind(ctx); let created=0, disposed=0;
  ctx.newPage = async () => {
    const page = await getPage();
    page.goto = async (url) => {page.address=url;page.emit("framenavigated",page.mainFrame());return {ok:()=>true};};
    page.getByRole = () => ({
      count:async()=>1, isVisible:async()=>{throw Error("fixture observation unavailable");},
      async elementHandle(){created++;return {dispose:async()=>{disposed++;}};},
    });
    return page;
  };
  const origin = "http://127.0.0.1:4111";
  const s = await createAgentBrowserSession({browser:{newContext:async()=>ctx},origins:[origin],controls:{next:{action:"click",role:"button",name:"Next"}}});
  try {
    const r = await s.run({op:"open",url:origin+"/demo"});
    assert.equal(r.ok,false);assert.equal(r.outcome,"not_started");assert.equal(created,1);assert.equal(disposed,1);
  }finally{await s.operator.close();}
});
