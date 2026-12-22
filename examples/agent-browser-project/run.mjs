// A fixed-argv project function, never a persistent browser service.
import { once } from "node:events";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { launchFixtureBrowser } from "../../claude-skills/mso-camoufox/scripts/agent-launch.mjs";
import { createAgentBrowserSession } from "../../claude-skills/mso-camoufox/scripts/agent-session.mjs";

const CATALOG = new Set(["snapshot", "type_query", "show_details", "open_summary", "download_sample"]);
const QUERIES = new Set(["demo","motion","vector"]);
const sample = Buffer.from("MSO demonstration asset\n", "utf8");
const checksum = createHash("sha256").update(sample).digest("hex");
const error = (code) => Object.assign(new Error(code), { publicCode:code });
export function validateInput(value) {
  if (!value || Array.isArray(value) || typeof value !== "object" ||
    Object.keys(value).some(k => !["steps","query"].includes(k)) ||
    !Array.isArray(value.steps) || value.steps.length < 1 || value.steps.length > 8 ||
    value.steps.some(step => !CATALOG.has(step)) || (value.query !== undefined && !QUERIES.has(value.query))) {
    throw error("invalid_fixture_recipe");
  }
  return { steps:[...value.steps],query:value.query ?? "demo" };
}
export async function startDemoServer() {
  const html = (title) => `<!doctype html><html lang="en"><meta charset="utf-8"><title>MSO Test Catalog</title>
<h1>Catalog</h1><label>Query<input type="text" id="q" autocomplete="off"></label>
<button type="button" id="details">Show details</button> <a href="/sample.txt" download>Download sample</a>
<p data-mso-agent-observe>${title}</p>
<script>const q=document.getElementById("q"),s=document.querySelector("p");q.oninput=()=>{s.textContent="Query: "+q.value;};
document.getElementById("details").onclick=()=>{s.textContent="Details are open";};</script></html>`;
  const server=createServer((req,res)=>{
    const allowed=req.method==="GET" || req.method==="HEAD";
    const route = req.url;
    if (!allowed || !["/catalog","/summary","/sample.txt"].includes(route)) {
      res.writeHead(allowed?404:405);return res.end();
    }
    if (route==="/sample.txt") {
      res.writeHead(200,{"content-type":"text/plain","content-length":sample.length,"content-disposition":"attachment; filename=sample.txt"});
      return res.end(req.method==="GET"?sample:undefined);
    }
    res.writeHead(200,{"content-type":"text/html; charset=utf-8","cache-control":"no-store"});
    res.end(req.method==="GET"?html(route==="/catalog"?"Catalog ready":"Summary ready"):undefined);
  });
  server.listen(0,"127.0.0.1");await once(server,"listening");
  return {
    origin:"http://127.0.0.1:"+server.address().port,
    async close(){server.closeAllConnections();await new Promise((r)=>server.close(r));},
  };
}
export async function runDemo(browser,input,{deadlineAt=performance.now()+25_000}={}) {
  const recipe=validateInput(input);
  if (performance.now() >= deadlineAt) return {ok:false,scope:"loopback_demo",step:"open",error:"fixture_time_budget",outcome:"not_started",observed:[]};
  const site=await startDemoServer();
  let session;
  try {
    session=await createAgentBrowserSession({browser, origins:[site.origin], timeoutMs:10_000, controls:{
      query:{role:"textbox",name:"Query",action:"type"},
      details:{role:"button",name:"Show details",action:"click"},
      sample:{role:"link",name:"Download sample",action:"download",downloadUrl:site.origin+"/sample.txt",expectedSha256:checksum},
    }});
    // Bound the entire recipe as well as each action. A dispatched mutation is never retried.
    async function call(c) {
      const remaining=Math.ceil(deadlineAt-performance.now());
      if(remaining<=0) return {ok:false,error:"fixture_time_budget",outcome:"not_started"};
      let timer;
      try {
        return await Promise.race([session.run(c),new Promise(resolve=>{
          timer=setTimeout(()=>{
            void session.operator.close().catch(()=>{});
            resolve({ok:false,error:"fixture_time_budget",outcome:["open","snapshot"].includes(c.op)?"not_started":"unknown"});
          },remaining);
        })]);
      } finally {clearTimeout(timer);}
    }
    let current=await call({op:"open",url:site.origin+"/catalog"});
    const observed=[];
    const failure=(r,step)=>({ok:false,scope:"loopback_demo",step,error:r.error,outcome:r.outcome,observed});
    if (!current.ok) return failure(current,"open");
    for (const [i,step] of recipe.steps.entries()) {
      const {tabId,revision}=current, id="demo-"+(i+1);
      const action=step==="snapshot"?{op:"snapshot",tabId}
        :step==="open_summary"?{op:"navigate",tabId,revision,id,url:site.origin+"/summary"}
        :step==="type_query"?{op:"type",tabId,revision,id,target:"query",text:recipe.query}
        :step==="show_details"?{op:"click",tabId,revision,id,target:"details"}
        :{op:"download",tabId,revision,id,target:"sample"};
      current=await call(action);
      if(!current.ok) return failure(current,step);
      const row={step,text:current.text};
      if(step==="download_sample") {
        if(!current.artifact || !session.operator.readArtifact(current.artifact.id).equals(sample)) throw error("fixture_file_mismatch");
        row.download={bytes:current.artifact.bytes,sha256:current.artifact.sha256,referenceMatched:true};
      }
      observed.push(row);
    }
    return {ok:true,scope:"loopback_demo",session:"disposable",observed};
  } finally {try {await session?.operator.close();} finally {await site.close();}}
}
async function main(){
  const parts=[];let size=0;
  for await (const part of process.stdin) {
    size+=part.length;if(size>1024) throw error("invalid_fixture_recipe");parts.push(part);
  }
  let input;
  try {input=validateInput(JSON.parse(Buffer.concat(parts).toString("utf8")));}
  catch {throw error("invalid_fixture_recipe");}
  let launched;
  try {
    let chromium;
    try {({chromium}=await import("@playwright/test"));} catch {throw error("playwright_dependency_unavailable");}
    try {
      launched=await launchFixtureBrowser(chromium);
    } catch {throw error("sandboxed_browser_unavailable");}
    const result=await runDemo(launched.browser,input,{deadlineAt:25_000});
    process.stdout.write(JSON.stringify(result)+"\n");if(!result.ok) process.exitCode=1;
  } finally {await launched?.close();}
}
if (process.argv[1] && import.meta.url===pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((e)=>{process.stdout.write(JSON.stringify({ok:false,scope:"loopback_demo",error:e.publicCode??"fixture_unavailable"})+"\n");process.exitCode=1;});
}
