import { inlineScripts } from "../../scripts/test-support/inline-scripts";
import {beforeEach,afterEach,it,expect,vi} from "vitest";
import {promises as fs} from "node:fs";
import os from "node:os";
import path from "node:path";
let root:string;
beforeEach(async()=>{root=await fs.mkdtemp(path.join(os.tmpdir(),"mso-contract-model-"));process.env.OS_INFRA_STORE=path.join(root,"infra.json");vi.resetModules();});
afterEach(async()=>{delete process.env.OS_INFRA_STORE;await fs.rm(root,{recursive:true,force:true});vi.resetModules();});
it("uses the same native metadata services through actual MCP calls and rejects insufficient scope",async()=>{
  const {dispatch}=await import("./dispatch");
  const call=(id:number,name:string,args:Record<string,unknown>,scope:"read"|"write"|"exec"="exec")=>dispatch({id,method:"tools/call",params:{name,arguments:args}},scope,"test",{principal:"mcp-client:integration-contract",sessionId:"integration-contract",toolProfile:"chatgpt"});
  const denied=await call(1,"integration_manage",{action:"user.create",user:"alice",confirm:true},"read");expect(denied.error??denied.result).toBeTruthy();
  const {readIntegrationState}=await import("@/lib/infra/connection-storage");expect((await readIntegrationState()).users).toEqual({});
  const created=await call(2,"integration_manage",{action:"user.create",user:"alice",confirm:true});expect(created.error).toBeUndefined();expect((created.result as any)?.structuredContent?.result?.ok).toBe(true);
  const added=await call(3,"integration_manage",{action:"connection.create",user:"alice",provider:"convex-cloud",connection:"mimin-production",authMethod:"deployment",source:"direct",confirm:true});expect(added.error).toBeUndefined();
  const metadata=await call(4,"integration_query",{view:"resolve",user:"alice",provider:"convex-cloud",connection:"mimin-production"});expect((metadata.result as any)?.structuredContent?.result).toMatchObject({user:"alice",id:"mimin-production",source:"direct",authMethod:"deployment"});
  const inputRejected=await call(5,"integration_manage",{action:"user.create",user:"eve",confirm:true,token:"synthetic"});expect((await readIntegrationState()).users.eve).toBeUndefined();expect(inputRejected.error??(inputRejected.result as any)?.isError).toBeTruthy();
});
it("exposes metadata-only Integration Variables through the compact query/manage contract",async()=>{
  const {INTEGRATION_TOOLS}=await import("./tools-integrations");
  const query=INTEGRATION_TOOLS.find(entry=>entry.name==="integration_query")!,manage=INTEGRATION_TOOLS.find(entry=>entry.name==="integration_manage")!;
  const q=query.inputSchema as {properties?:Record<string,{enum?:string[]}>},m=manage.inputSchema as {properties?:Record<string,{enum?:string[]}>};
  expect(q.properties?.view?.enum).toContain("variables");expect(m.properties?.action?.enum).toEqual(expect.arrayContaining(["variable.set","variable.delete"]));
  expect(m.properties).not.toHaveProperty("value");expect(m.properties).not.toHaveProperty("secret");
});
it("keeps share/unshare in the same integration management contract without accepting secret values",async()=>{
  const {INTEGRATION_TOOLS}=await import("./tools-integrations");const tool=INTEGRATION_TOOLS.find(entry=>entry.name==="integration_manage")!;const schema=tool.inputSchema as {properties?:Record<string,{enum?:string[]}>};const actions=schema.properties?.action?.enum??[];expect(actions).toContain("connection.share");expect(actions).toContain("connection.duplicate");expect(actions).toContain("connection.unshare");expect(actions).toContain("variable.set");expect(actions).toContain("variable.delete");expect(schema.properties).toHaveProperty("target");expect(schema.properties).toHaveProperty("targetConnection");expect(schema.properties).toHaveProperty("label");expect(schema.properties).toHaveProperty("key");expect(schema.properties).not.toHaveProperty("token");expect(schema.properties).not.toHaveProperty("apiKey");
});
it("exposes the bounded Dokploy application operations through integration_execute without adding a generic request escape hatch",async()=>{
  const {INTEGRATION_TOOLS}=await import("./tools-integrations");
  const tool=INTEGRATION_TOOLS.find(entry=>entry.name==="integration_execute")!;
  const schema=tool.inputSchema as {properties?:Record<string,{enum?:string[]}>};
  const operations=schema.properties?.operation?.enum??[];
  expect(operations).toContain("dokploy.applications.list");
  expect(operations).toContain("dokploy.gitProviders.list");
  expect(operations).toContain("dokploy.github.repositories.list");
  expect(operations).toContain("dokploy.application.ensureGithub");
  expect(operations).toContain("dokploy.domain.ensure");
  expect(operations).toContain("dokploy.dockerfile");
  expect(operations).toContain("dokploy.application.publicEnv.upsert");
  expect(operations).toContain("mcp.tools.list");
  expect(operations).toContain("mcp.tool");
  // The one request operation belongs to the owner's own Custom API: fixed address, allowed methods, no redirects.
  // Every reviewed provider keeps typed operations only.
  expect(operations.filter(operation=>/request|fetch|raw/i.test(operation))).toEqual(["custom-api.request"]);
});
it("returns identity-bound setup only in UI-private metadata on both supported MCP profiles",async()=>{
  const {integrationManage}=await import("@/lib/infra/connection-manage");await integrationManage({action:"user.create",user:"alice",confirm:true});await integrationManage({action:"connection.create",user:"alice",provider:"github",connection:"work",source:"direct",authMethod:"direct",confirm:true});
  const {dispatch}=await import("./dispatch");
  const ids = new Set<string>();
  for(const profile of ["full","chatgpt"] as const){
    const result=await dispatch({id:1,method:"tools/call",params:{name:"integration_setup_open",arguments:{user:"alice",provider:"github",connection:"work"}}},"write","test",{principal:"mcp-client:integration-contract",sessionId:"integration-contract",toolProfile:profile});
    const wire=result.result as any;expect(result.error).toBeUndefined();expect(wire.structuredContent.setup).toMatchObject({user:"alice",connection:"work",source:"direct"});
    const formId = wire.structuredContent.setup.formId;
    expect(formId).toMatch(/^[a-f0-9-]{36}$/);
    expect(wire._meta?.integrationSetup?.formId).toBe(formId);
    expect(ids.has(formId)).toBe(false);
    ids.add(formId);
    const token=wire._meta?.integrationSetup?.token;expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);expect(JSON.stringify(wire.content)).not.toContain(token);expect(JSON.stringify(wire.structuredContent)).not.toContain(token);
  }
});
it("keeps current and older Page resources readable alongside the canonical List and Block",async()=>{
  const {readUiResource,listUiResources,MSO_PAGE_URI}=await import("./ui-resources");
  expect(await listUiResources()).toHaveLength(4);const html=(await readUiResource(MSO_PAGE_URI))!.text;
  for(const version of [1,2,3,4,5,6])expect((await readUiResource(`ui://mso/page-v${version}.html`))?.text).toBe(html);
  expect(html).toContain("mountConnectionManager");expect(html).toContain("data-display-mode");
  const script=inlineScripts(html)[0];expect(()=>new Function(script!)).not.toThrow();
});
