#!/usr/bin/env node
// Browser contract for responsive native views and registry-reviewed sandboxed demos.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import AxeBuilder from "@axe-core/playwright";
import { chromium } from "@playwright/test";
import path from "node:path";
import { mkdir, chmod } from "node:fs/promises";
import { checkIntegrationLayout } from "./mcp-page-integrations-layout.mjs";
import { checkWidgets } from "./mcp-widget-host.mjs";

const registry = [{
  id: "play-together",
  title: "Play Together",
  description: "Controlled external app fixture",
  origin: "https://game.example.com",
  startPath: "/embed",
  renderer: "iframe",
  presentation: "inline",
  environment: "production",
  sandbox: "allow-scripts allow-same-origin",
}];
const resource = JSON.parse(execFileSync(
  "bun",
  ["-e", 'import { MSO_PAGE_RESOURCE } from "./lib/mcp/ui-surface"; console.log(JSON.stringify(await MSO_PAGE_RESOURCE))'],
  { encoding: "utf8", env: { ...process.env, MSO_SURFACE_APPS_JSON: JSON.stringify(registry), OS_PUBLIC_ORIGIN: "https://mso.example.com", OS_MCP_UI_ORIGIN: "https://mso-ui.example.com" } },
));
const listResource = JSON.parse(execFileSync(
  "bun",
  ["-e", 'import { MSO_LIST_RESOURCE } from "./lib/mcp/ui-list"; console.log(JSON.stringify(MSO_LIST_RESOURCE))'],
  { encoding: "utf8", env: { ...process.env, OS_PUBLIC_ORIGIN: "https://mso.example.com", OS_MCP_UI_ORIGIN: "https://mso-ui.example.com" } },
));
const blockResource = JSON.parse(execFileSync(
  "bun", ["-e", 'import { MSO_BLOCK_RESOURCE } from "./lib/mcp/ui-block"; console.log(JSON.stringify(MSO_BLOCK_RESOURCE))'],
  { encoding: "utf8", env: { ...process.env, OS_PUBLIC_ORIGIN: "https://mso.example.com", OS_MCP_UI_ORIGIN: "https://mso-ui.example.com" } },
));
const output = {
  route: "/apps/play-together",
  kind: "app",
  title: "Play Together",
  openPath: "/browser",
  catalog: [],
  app: {
    id: "play-together",
    title: "Play Together",
    description: "Controlled external app fixture",
    origin: "https://game.example.com",
    startPath: "/embed",
    renderer: "iframe",
    presentation: "inline",
    environment: "production",
    reason: "External apps use the remote-browser seam so the ChatGPT Page stays free of nested external iframes.",
    url: "https://game.example.com/embed",
  },
};

assert.equal(listResource.uri, "ui://mso/list-v4.html");
assert.deepEqual(listResource._meta.ui.csp.connectDomains, []);
assert.deepEqual(listResource._meta.ui.csp.resourceDomains, []);
assert.equal(resource.uri, "ui://mso/page-v18.html");
assert.deepEqual(resource._meta.ui.csp.frameDomains, [registry[0].origin]);
assert.deepEqual(resource._meta["openai/widgetCSP"].frame_domains, [registry[0].origin]);
assert(resource.text.includes('el("iframe","preview-frame")'));
assert(!resource.text.includes("mountReviewedFrame"));
assert(resource.text.includes('"renderer":"iframe"'));

const browser = await chromium.launch({ ...(process.env.CHROME_PATH ? {executablePath:process.env.CHROME_PATH} : {}), args: ["--no-sandbox", "--disable-dev-shm-usage"] });
let assertions = 9;
try {
  await checkWidgets(browser, { list: listResource, block: blockResource, page: resource });
  const listContext=await browser.newContext({viewport:{width:640,height:720}});
  const listPage=await listContext.newPage();
  const listOutput={title:"Projects",description:"Model-selected projects",layout:"list",searchable:true,emptyMessage:"No projects.",items:[
    {id:"baton",title:"Batonly",subtitle:"Project management",badge:"Active",status:"success",icon:"project",meta:[{label:"Branch",value:"main"}],actions:[{id:"open",label:"Open",style:"primary",prompt:"Open this project with render_mso_page."}]},
    {id:"careerpack",title:"CareerPack",subtitle:"HR platform",badge:"Review",status:"info",icon:"project",meta:[],actions:[]},
  ],actions:[]};
  await listPage.route("https://mso-ui.example.com/list",route=>route.fulfill({contentType:"text/html",body:`<!doctype html><script>window.followUps=[];window.openai={toolOutput:${JSON.stringify(listOutput)},sendFollowUpMessage:async x=>window.followUps.push(x),setWidgetState:()=>{}}</script>${listResource.text}`}));
  await listPage.goto("https://mso-ui.example.com/list");
  assert.equal(await listPage.locator(".item").count(),2);assertions++;
  await listPage.getByRole("searchbox").fill("career");
  assert.equal(await listPage.locator(".item").count(),1);assertions++;
  await listPage.getByRole("searchbox").fill("");
  await listPage.getByRole("button",{name:"Open",exact:true}).click();
  await listPage.waitForFunction(()=>window.followUps?.length===1);
  assert.match(await listPage.evaluate(()=>window.followUps[0].prompt),/baton/);assertions++;
  const listAudit=await new AxeBuilder({page:listPage}).include(".mso-list").withTags(["wcag2a","wcag2aa","wcag21aa"]).analyze();
  assert.deepEqual(listAudit.violations.map(v=>v.id),[]);assertions++;
  await listPage.close();
  await listContext.close();

  // Standards-first compact widget host: initialize over ui/*, deliver tool
  // results through notifications, and receive the follow-up through ui/message.
  const standardContext=await browser.newContext({viewport:{width:640,height:720}});
  const standardPage=await standardContext.newPage();
  await standardPage.route("https://mso-ui.example.com/list-standard",route=>route.fulfill({contentType:"text/html",body:'<!doctype html><script>window.openai={setWidgetState:()=>{}}</script>'+listResource.text}));
  await standardPage.route("https://chatgpt.com/list-standard",route=>route.fulfill({contentType:"text/html",body:'<!doctype html><iframe id="app" src="https://mso-ui.example.com/list-standard" style="width:100%;height:600px"></iframe><script>window.messages=[];window.listOutput='+JSON.stringify(listOutput)+';window.addEventListener("message",event=>{const frame=document.getElementById("app"),m=event.data;if(event.origin!=="https://mso-ui.example.com"||event.source!==frame.contentWindow||!m||m.jsonrpc!=="2.0")return;if(m.method==="ui/initialize")event.source.postMessage({jsonrpc:"2.0",id:m.id,result:{protocolVersion:"2026-01-26",hostContext:{theme:"light"}}},"https://mso-ui.example.com");else if(m.method==="ui/notifications/initialized"){window.initialized=true;event.source.postMessage({jsonrpc:"2.0",method:"ui/notifications/tool-result",params:{structuredContent:window.listOutput}},"https://mso-ui.example.com")}else if(m.method==="ui/message"){window.messages.push(m.params);if(m.id!==undefined)event.source.postMessage({jsonrpc:"2.0",id:m.id,result:{}},"https://mso-ui.example.com")}});</script>'}));
  await standardPage.goto("https://chatgpt.com/list-standard");
  const standardList=standardPage.frameLocator('iframe[src="https://mso-ui.example.com/list-standard"]');
  await standardList.locator(".item").first().waitFor();
  assert.equal(await standardList.locator(".item").count(),2);assertions++;
  assert.equal(await standardPage.evaluate(()=>window.initialized),true);assertions++;
  await standardList.getByRole("button",{name:"Open",exact:true}).click();
  await standardPage.waitForFunction(()=>window.messages?.length===1);
  assert.match(await standardPage.evaluate(()=>window.messages[0].content[0].text),/baton/);assertions++;
  await standardPage.close();
  await standardContext.close();
  for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 800 }]) {
    const page = await browser.newPage({ viewport });
    await page.route("https://mso-ui.example.com/qa", (route) => route.fulfill({
      contentType: "text/html",
      body: `<script>window.openai={toolOutput:${JSON.stringify({ structuredContent: output })}}</script>${resource.text}`,
    }));
    await page.route("https://chatgpt.com/qa", (route) => route.fulfill({
      contentType: "text/html",
      body: '<!doctype html><iframe src="https://mso-ui.example.com/qa" style="width:100%;height:740px"></iframe>',
    }));

    await page.route("https://game.example.com/embed",route=>route.fulfill({contentType:"text/html",body:'<!doctype html><html lang="en"><title>Demo</title><button onclick="this.textContent=Number(this.textContent)+1">0</button></html>'}));
    await page.goto("https://chatgpt.com/qa");
    const component = page.frameLocator('iframe[src="https://mso-ui.example.com/qa"]');
    const demo=component.frameLocator("iframe");await demo.getByRole("button",{name:"0",exact:true}).click();
    await demo.getByRole("button",{name:"1",exact:true}).waitFor();assertions++;
    assert.equal(await component.locator("iframe").getAttribute("sandbox"),registry[0].sandbox);assertions++;
    assert.equal(await component.locator("iframe").getAttribute("referrerpolicy"),"no-referrer");assertions++;
    assert.equal(await component.locator("iframe").getAttribute("src"),output.app.url);assertions++;
    assert.equal(await component.locator("#open").getAttribute("data-mso-path"),"/browser");assertions++;
    console.log(`PASS reviewed interactive demo ${viewport.width}x${viewport.height}`);
    await page.close();
  }
  // Reproduce a small initial host frame with legacy maxHeight=200. Standard
  // containerDimensions must win and resize it to the complete work area.
  const github = {
    user: "studio", id: "personal-github", label: "Personal GitHub account", provider: "github",
    source: "direct", authMethod: "pat", isDefault: true, state: "verified",
    fields: [{key:"token",label:"Personal access token (manual fallback)",secret:true,stored:true}],
  };
  const snapshot={user:"studio",users:[{id:"studio",label:"Studio",isDefault:true}],connections:[github],bindings:[]};
  const integrationOutput={route:"/integrations",kind:"integrations",title:"Integrations",openPath:"/integrations",integrations:snapshot};
  const context=await browser.newContext({viewport:{width:768,height:900}});
  const page=await context.newPage();
  const errors=[];page.on("pageerror",error=>errors.push(error.message));
  await page.route("https://mso-ui.example.com/qa",route=>route.fulfill({contentType:"text/html",body:`<!doctype html><script>window.openai={maxHeight:200,theme:"light",toolOutput:${JSON.stringify({structuredContent:integrationOutput})}}</script>${resource.text}`}));
  await page.route("https://chatgpt.com/qa",route=>route.fulfill({contentType:"text/html",body:`<!doctype html><html lang="en"><title>MSO host test</title><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0;background:#171717}iframe{display:block;border:0;width:100%;height:140px}</style><script>
  window.hostContext={theme:"dark",displayMode:"inline",availableDisplayModes:["inline","fullscreen"],containerDimensions:{maxHeight:680}};
  window.addEventListener("message",event=>{
    const m=event.data;if(!m||m.jsonrpc!=="2.0")return;
    const frame=document.querySelector("iframe");if(event.origin!=="https://mso-ui.example.com"||event.source!==frame.contentWindow)return;let result;
    if(m.method==="ui/initialize")result={protocolVersion:"2026-01-26",hostContext:window.hostContext};
    else if(m.method==="ui/notifications/size-changed"){window.lastSize=m.params;frame.style.height=m.params.height+"px";return}
    else if(m.method==="ui/request-display-mode"){window.hostContext.displayMode=m.params.mode;frame.style.height=m.params.mode==="fullscreen"?"900px":"680px";result={mode:m.params.mode}}
    else if(m.method==="tools/call"){
      window.lastTool=m.params;const name=m.params.name,args=m.params.arguments;
      let data=${JSON.stringify(snapshot)};
      if(name==="render_mso_page")data={route:args.route,kind:args.route.slice(1),title:args.route.slice(1),project:args.project,openPath:"/assistant/mcp"};
      if(name==="vps_status")data={health:{cpu:{pct:12,cores:4},mem:{used:32,total:100},disk:{used:44,total:100}},apps:[]};
      if(name==="agent_sessions_list")data=[{id:"session-fixture",title:"Delivery session",source:"mcp"}];
      if(name==="session_artifacts")data={artifacts:[{id:"asset-fixture",filename:"Preview image",mimeType:"image/png",bytes:12}]};
      result={structuredContent:{result:data}};
    }
    else return;
    if(m.id!==undefined)event.source.postMessage({jsonrpc:"2.0",id:m.id,result},"https://mso-ui.example.com");
  });
  </script><iframe title="MSO Page" src="https://mso-ui.example.com/qa"></iframe></html>`}));
  await page.goto("https://chatgpt.com/qa");
  const component=page.frameLocator("iframe"),surface=component.locator(".surface"),body=component.locator("#surface-body");
  await component.getByRole("navigation",{name:"Integrations sections",exact:true}).waitFor();
  await page.waitForFunction(()=>window.lastSize?.height===680);
  assert.equal(await surface.evaluate(el=>el.getBoundingClientRect().height),680);assertions++;
  assert.equal(await component.locator("html").getAttribute("data-theme"),"dark");assertions++;
  assert.equal(await component.locator(".brand svg").count(),1);assertions++;
  assert.equal(await component.locator("#surface-pip").isVisible(),false);assertions++;
  assert(await body.evaluate(el=>el.clientHeight>580),"work area must not collapse to the heading");assertions++;
  for(const width of [280,320,390,736,1280]){
    await page.setViewportSize({width,height:900});
    assert(await component.locator("html").evaluate(el=>el.scrollWidth<=innerWidth+1),"no horizontal overflow at "+width);assertions++;
    assert.equal(Math.round(await surface.evaluate(el=>el.getBoundingClientRect().height)),680);assertions++;
  }
  await checkIntegrationLayout(page,component);assertions+=6;
  await page.setViewportSize({width:736,height:900});
  await component.getByRole("button",{name:"Fullscreen",exact:true}).click();
  await component.getByRole("button",{name:"Exit fullscreen",exact:true}).waitFor();
  assert.equal(await surface.evaluate(el=>el.getBoundingClientRect().height),900);assertions++;
  await component.getByRole("button",{name:"Exit fullscreen",exact:true}).click();
  await component.getByRole("button",{name:"Fullscreen",exact:true}).waitFor();
  const setContext=async context=>{
    await page.evaluate(context=>{window.hostContext={...window.hostContext,...context};document.querySelector("iframe").contentWindow.postMessage({jsonrpc:"2.0",method:"ui/notifications/host-context-changed",params:context},"https://mso-ui.example.com")},context);
    await page.waitForFunction(height=>window.lastSize?.height===height,context.containerDimensions.height??context.containerDimensions.maxHeight);
  };
  await setContext({theme:"light",containerDimensions:{height:720}});
  assert.equal(await surface.evaluate(el=>el.getBoundingClientRect().height),720);assertions++;
  assert.equal(await component.locator("html").getAttribute("data-theme"),"light");assertions++;
  await setContext({theme:"dark",containerDimensions:{maxHeight:680}});
  const imageDir=process.env.MSO_SCREENSHOT_DIR;
  const saveScreenshot=async name=>{const file=path.join(imageDir,name);await page.locator("iframe").screenshot({path:file});await chmod(file,0o600)};
  if(imageDir){await mkdir(imageDir,{recursive:true});await saveScreenshot("mso-page-integrations.png")}
  await setContext({theme:"light",containerDimensions:{height:200},styles:{variables:{"--font-family":"system-ui","--font-text-md-size":"18px","--font-text-sm-size":"16px","--border-radius-sm":"3px","--color-background-primary":"#ffffff","--color-text-primary":"#151515"}}});
  await page.setViewportSize({width:320,height:900});
  assert(await body.evaluate(el=>el.clientHeight>=130),"tiny embed keeps a usable scroll area");assertions++;
  const mobileSections=component.getByRole("button",{name:"Integrations sections",exact:true});assert.equal(await mobileSections.evaluate(el=>getComputedStyle(el).fontSize),"16px");assertions++;
  assert.equal(await mobileSections.evaluate(el=>getComputedStyle(el).borderRadius),"3px");assertions++;
  await mobileSections.click();await component.getByRole("navigation",{name:"Integrations sections",exact:true}).getByRole("button",{name:"Cloudflare",exact:true}).click();
  await component.getByRole("heading",{name:"Cloudflare",exact:true}).waitFor();assertions++;
  if(imageDir)await saveScreenshot("mso-page-320x200.png");
  await component.getByRole("combobox",{name:"MSO page",exact:true}).selectOption("/monitor");
  for(const metric of ["12%","32%","44%"]){await component.getByText(metric,{exact:true}).waitFor();assertions++}
  await component.getByRole("combobox",{name:"MSO page",exact:true}).selectOption("/sessions");
  await component.getByText("Delivery session",{exact:true}).waitFor();assertions++;
  await component.getByRole("combobox",{name:"MSO page",exact:true}).selectOption("/assets");
  await component.getByText("Preview image",{exact:true}).waitFor();assertions++;
  await component.getByRole("combobox",{name:"MSO page",exact:true}).selectOption("/integrations");
  await setContext({theme:"dark",containerDimensions:{height:680},styles:{variables:{}}});
  await page.setViewportSize({width:736,height:900});
  await component.getByRole("navigation",{name:"Integrations sections",exact:true}).getByRole("button",{name:"Add project MCP",exact:true}).click();
  await component.getByRole("heading",{name:"Add MCP to project",exact:true}).waitFor();
  if(imageDir)await saveScreenshot("mso-page-add-mcp.png");
  const audit=await new AxeBuilder({page}).withTags(["wcag2a","wcag2aa","wcag21aa"]).analyze();
  assert.deepEqual(audit.violations.map(v=>({id:v.id,targets:v.nodes.map(n=>n.target)})),[]);assertions++;
  assert.deepEqual(errors,[]);assertions++;
  await page.close();
  console.log(`MCP Page browser checks: ${assertions} assertions passed (full height, host resize, theme, mobile, logo, progressive Add MCP, fullscreen)`);
} finally {
  await browser.close();
}
