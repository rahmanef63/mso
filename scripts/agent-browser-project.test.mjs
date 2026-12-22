import {test} from "node:test";
import assert from "node:assert/strict";
import { readFile, stat } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { validateInput, startDemoServer, runDemo } from "../examples/agent-browser-project/run.mjs";
import { launchFixtureBrowser } from "../claude-skills/mso-camoufox/scripts/agent-launch.mjs";

const dir=resolve(dirname(fileURLToPath(import.meta.url)),"../examples/agent-browser-project");
test("project manifest pins one command; nested recipe is independently validated",async()=>{
 const m=JSON.parse(await readFile(resolve(dir,".mso/functions.json"),"utf8"));
 assert.equal(m.version,1);assert.equal(m.functions.length,1);
 const f=m.functions[0];assert.equal(f.name,"browse_demo");assert.deepEqual(f.command,["node","run.mjs"]);
 assert.equal(f.inputSchema.additionalProperties,false);assert.equal(f.timeoutMs,30000);
 assert.deepEqual(validateInput({steps:["snapshot","type_query","show_details","open_summary","download_sample"]}).query,"demo");
 for(const value of [{steps:[]},{steps:Array(9).fill("snapshot")},{steps:["shell"]},{steps:[{op:"snapshot"}]},{steps:["snapshot"],principal:"owner"},{steps:["snapshot"],query:"not-a-demo-value"}]){
   assert.throws(()=>validateInput(value));
 }
});
test("real stdin child rejects client-supplied paths or unknown nested operation before browser launch",()=>{
 for(const input of [{steps:[{op:"click",target:"other"}]},{steps:["snapshot"],path:"DUMMY"}]){
   const child=spawnSync(process.execPath,["run.mjs"],{cwd:dir,input:JSON.stringify(input),encoding:"utf8",timeout:30000});
   assert.equal(child.error,undefined);assert.equal(child.status,1);assert.equal(child.stderr,"");
   assert.deepEqual(JSON.parse(child.stdout),{ok:false,scope:"loopback_demo",error:"invalid_fixture_recipe"});
 }
});
test("fixture serves only fixed paths and returns expected sample bytes",async()=>{
 const site=await startDemoServer();
 try {
  assert.match(site.origin,/^http:\/\/127\.0\.0\.1:\d+$/);
  assert.equal((await fetch(site.origin+"/other")).status,404);
  assert.equal((await fetch(site.origin+"/catalog",{method:"POST"})).status,405);
  assert.match(await (await fetch(site.origin+"/catalog")).text(),/Catalog ready/);
  assert.match(await (await fetch(site.origin+"/summary")).text(),/Summary ready/);
  assert.equal(await (await fetch(site.origin+"/sample.txt")).text(),"MSO demonstration asset\n");
 }finally{await site.close();}
});
test("launcher pins OS sandbox, clean HOME and a minimal headless environment, then cleans up",async()=>{
 let options,closed=false;
 const engine={launch:async(o)=>{options=o;return{close:async()=>{closed=true;}};}};
 const launched=await launchFixtureBrowser(engine);
 assert.equal(options.chromiumSandbox,true);assert.equal(options.headless,true);
 assert.deepEqual(Object.keys(options.env).sort(),["HOME","LANG","PATH","TMPDIR"]);
 assert.equal(options.env.HOME,options.env.TMPDIR);assert.notEqual(options.env.HOME,process.env.HOME);
 assert.ok((await stat(options.env.HOME)).isDirectory());
 await launched.close();assert.equal(closed,true);await assert.rejects(stat(options.env.HOME));
});

test("an expired overall budget refuses before opening any browser or issuing actions",async()=>{
 let opened=false;
 const result=await runDemo({newContext(){opened=true;throw Error();}}, {steps:["show_details"]},{deadlineAt:0});
 assert.equal(opened,false);assert.deepEqual(result,{ok:false,scope:"loopback_demo",step:"open",error:"fixture_time_budget",outcome:"not_started",observed:[]});
});
