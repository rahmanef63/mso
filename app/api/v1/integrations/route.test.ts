import {beforeEach,afterEach,it,expect,vi} from "vitest";
import {MsoRequest} from "@/lib/http/mso-fetch";
import {promises as fs} from "node:fs";
import path from "node:path";
import os from "node:os";
const auth=vi.hoisted(()=>({role:"owner" as string|null}));
vi.mock("@/lib/auth/require-session",()=>({getSessionContext:async()=>auth.role?{role:auth.role,session:{device_id:"synthetic-test-owner"}}:null}));
vi.mock("@/lib/host/audit-api",()=>({audit:vi.fn()}));
let root:string;
beforeEach(async()=>{auth.role="owner";root=await fs.mkdtemp(path.join(os.tmpdir(),"mso-integration-api-"));process.env.OS_INFRA_STORE=path.join(root,"infra.json");vi.resetModules();});
afterEach(async()=>{delete process.env.OS_INFRA_STORE;await fs.rm(root,{recursive:true,force:true});vi.resetModules();});
const req=(body:unknown)=>new MsoRequest("https://mso.example.com/api/v1/integrations",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
it("enforces Owner on profile metadata and mutations regardless of selected credential user",async()=>{
  const {GET,POST}=await import("./route");for(const role of [null,"viewer","operator"]){auth.role=role;expect((await GET(new MsoRequest("https://mso.example.com/api/v1/integrations"))).status).toBe(403);expect((await POST(req({mode:"manage",action:"user.create",confirm:true,user:"owner"}))).status).toBe(403);}
});
it("shares confirmed actions with the CLI/MCP core and rejects secret-shaped metadata",async()=>{
  const {GET,POST}=await import("./route");
  expect((await POST(req({mode:"manage",action:"user.create",user:"alice"}))).status).toBe(403);
  expect((await POST(req({mode:"manage",action:"user.create",confirm:true,user:"alice",token:"synthetic"}))).status).toBe(400);
  expect((await POST(req({mode:"manage",action:"user.create",confirm:true,user:"alice"}))).status).toBe(200);
  const response=await GET(new MsoRequest("https://mso.example.com/api/v1/integrations?view=users"));expect(await response.json()).toMatchObject({users:[{id:"alice"}],user:"alice"});
});
it("audits failed provider operations without copying rejected fields into the log", async () => {
  const { POST } = await import("./route");
  const { audit } = await import("@/lib/host/audit-api");
  vi.mocked(audit).mockClear();
  const response = await POST(req({
    mode: "execute", operation: "vercel.env.secretSetup", provider: "vercel",
    user: "untrusted-selector", connection: "preview", confirm: true,
    arguments: { key: "PRIVATE_KEY", value: "never-log-this" },
  }));
  expect(response.status).toBe(400);
  expect(audit).toHaveBeenCalledWith(expect.objectContaining({
    action: "infra.write", ok: false, target: "integrations",
    detail: "vercel.env.secretSetup.secret_input_forbidden",
  }));
  expect(JSON.stringify(vi.mocked(audit).mock.calls)).not.toMatch(/untrusted-selector|never-log-this|PRIVATE_KEY/);
});
it("returns the demo login refusal code the workspace explains to the owner",async()=>{
  const {POST}=await import("./route");
  const response=await POST(req({mode:"manage",action:"demo.create",confirm:true,cwd:root,email:"demo@example.com"}));
  expect([response.status,await response.json()]).toEqual([409,{error:"workspace_folder_not_bound"}]);
});
