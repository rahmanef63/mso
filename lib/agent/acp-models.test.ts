import assert from "node:assert/strict";
import { test } from "vitest";
import { AcpClient } from "./acp-client";
import { acpModelMenu } from "./acp-models";

const fixture = String.raw`
const write = m => process.stdout.write(JSON.stringify({ jsonrpc:"2.0", ...m })+"\n");
const options = currentValue => [
  { id:"mode",category:"mode",type:"select",currentValue:"read",options:[] },
  { id:"thinking",category:"thought_level",type:"select",currentValue:"high",options:[] },
  { id:"choice",category:"model",type:"select",currentValue,
    options:[{group:"Primary",options:[{value:"a",name:"A"},{value:"b",name:"B"},{value:"deny",name:"Deny"}]}] }
];
let requests = 0;
const send = (sessionId,update) => write({method:"session/update",params:{sessionId,update}});
require("node:readline").createInterface({input:process.stdin}).on("line", line => {
  const {method,id,params:p,result:r} = JSON.parse(line);
  const reply = result => write({id,result});
  if (method === "initialize") {
    if (p.clientCapabilities.terminal !== false || p.clientCapabilities.fs.readTextFile !== false
      || p.clientCapabilities.fs.writeTextFile !== false) process.exit(4);
    return reply({protocolVersion:1,agentCapabilities:{}});
  }
  if (method === "session/new") {
    if (p.mcpServers.length) process.exit(5);
    return reply({sessionId:"s",configOptions:options("a"),models:{availableModels:[{modelId:"wrong"}]}});
  }
  if (method === "session/set_config_option") {
    if (p.sessionId!=="s" || p.configId!=="choice") process.exit(3);
    requests++;
    if (p.value==="deny") return write({id,error:{code:-32602,message:"denied"}});
    return reply({configOptions:options(p.value)});
  }
  if (method === "test/count") return reply(requests);
  if (method === "session/prompt") {
    send("other",{sessionUpdate:"agent_message_chunk",content:{type:"text",text:"ignored"}});
    send("s",{sessionUpdate:"agent_message_chunk",content:{type:"text",text:"hello"}});
    send("s",{sessionUpdate:"config_option_update",configOptions:options("b")});
    for (const sessionId of ["other","s"]) write({id:sessionId,method:"session/request_permission",
      params:{sessionId,toolCall:{toolCallId:"t"},options:[{optionId:"yes",kind:"allow_once"},{optionId:"no",kind:"reject_once"}]}});
    global.pending=id;return;
  }
  if (id==="other") { if(r.outcome.outcome!=="cancelled")process.exit(6);return; }
  if (id==="s") return write({id:global.pending,result:{stopReason:r.outcome.optionId==="no"?"end_turn":"refusal"}});
  write({id,error:{code:-32601,message:"unsupported"}});
});
`;
const peer = () => new AcpClient({command:process.execPath,args:["-e",fixture],env:{},controlTimeoutMs:3000,promptTimeoutMs:3000});
test("ACP model groups outrank legacy rows and switch only on a complete response", async t => {
  const client=peer();
  t.onTestFinished(()=>client.dispose());
  await client.initialize();
  const id=await client.newSession({cwd:process.cwd()});
  assert.deepEqual(client.sessionModels(id).models.map(row=>row.id),["a","b","deny"]);
  assert.equal(client.sessionModels(id).current,"a");
  const snapshot=client.sessionModels(id);
  snapshot.models.push({id:"foreign",name:"other"});
  await assert.rejects(client.setSessionModel(id,"foreign"),/acp_model_unavailable/);
  await assert.rejects(client.setSessionModel("other","a"),/acp_model_unavailable/);
  assert.equal(await client.request("test/count",{}),0);
  assert.equal((await client.setSessionModel(id,"b")).current,"b");
  await assert.rejects(client.setSessionModel(id,"deny"));
  assert.equal(client.sessionModels(id).current,"b");
  assert.equal(await client.request("test/count",{}),2);
  await assert.rejects(client.loadSession({sessionId:"other",cwd:process.cwd()}),/acp_session_load_unsupported/);
  client.dispose();
  assert.deepEqual(client.sessionModels(id).models,[]);
});
test("ACP permission checks and updates belong to the active session only", async t => {
  const client=peer(), asked:string[]=[], received:string[]=[];
  t.onTestFinished(()=>client.dispose());
  client.onUpdate=x=>{if (x.kind==="agent_message") received.push(x.text);};
  client.permissionPolicy=async p=>{asked.push(p.sessionId);return false;};
  await client.initialize();
  const id=await client.newSession({cwd:process.cwd()});
  const run=client.prompt(id,"Synthetic test");
  await assert.rejects(client.setSessionModel(id,"a"),/acp_session_busy/);
  assert.equal(await run,"end_turn");
  assert.deepEqual(asked,["s"]);
  assert.deepEqual(received,["hello"]);
  assert.equal(client.sessionModels(id).current,"b");
});
test("legacy ACP model discovery stays read-only, malformed selectors fail closed", () => {
  const models={currentModelId:"gem",availableModels:[{modelId:"gem",name:"Gemini sample",_meta:{private:true}}]};
  assert.deepEqual(acpModelMenu({models}),{configId:null,current:"gem",models:[{id:"gem",name:"Gemini sample"}]});
  assert.deepEqual(acpModelMenu({models,configOptions:[{category:"model",type:"boolean"}]}).models,[]);
  assert.equal(acpModelMenu({models:{...models,currentModelId:"removed"}}).current,null);
});
