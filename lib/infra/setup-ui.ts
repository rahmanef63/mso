import { SETTINGS_COMPACT_MAX } from "@/lib/presentation/responsive-contract";
// The same DOM-only form runs in a temporary browser page and in MSO Page.
// No input, capability, or provider response is sent through the MCP bridge.
export const INTEGRATION_FORM_STYLE = String.raw`
[hidden]{display:none!important}
.integration{container:integration / inline-size;max-width:var(--settings-content-width);margin:auto;font:var(--type-small)/var(--line-body) var(--font-body);color:var(--foreground)}
.integration.setup-mounted{overflow:auto;padding:var(--space-4)}
.integration .setup-card{max-width:var(--measure-copy);margin:var(--space-3) auto 0;padding:var(--space-4);border:var(--stroke) solid var(--border);border-radius:var(--radius-panel);background:var(--settings-card)}
.integration .setup-header{display:flex;align-items:center;gap:var(--space-3);margin-bottom:var(--space-4)}
.integration .setup-header h2,.integration .setup-header p{margin:0;overflow-wrap:anywhere}
.integration .setup-header h2:focus{outline:none}
.integration .setup-header svg{width:var(--brand-size);height:var(--brand-size);fill:currentColor;flex:none}
.integration .setup-card input::placeholder{color:var(--muted-foreground);opacity:1}
.integration h2{font:var(--weight-bold) var(--type-title)/var(--line-title) var(--font-display);margin:0 0 var(--space-2)}.integration p{color:var(--muted-foreground);margin:var(--space-2) 0 var(--space-3)}
.integration label{display:flex;align-items:baseline;gap:var(--space-2);flex-wrap:wrap;font-weight:var(--weight-strong);margin-bottom:var(--space-1)}.integration label .field-source{font-size:var(--type-caption);font-weight:var(--weight-medium)}
.integration input,.integration select{width:100%;min-width:0;min-height:var(--control-size);border:var(--stroke) solid var(--input);border-radius:var(--radius-control);background:var(--secondary);color:var(--foreground);padding:var(--space-2) var(--space-3);font:var(--type-body)/var(--line-body) var(--font-body)}
/* Native select popups are painted by the UA, not by our stylesheet: Chromium
   painted a light popup while the option TEXT kept our near-inverted
   --foreground, so a dark shell read as light-on-light. Painting the options from
   the same tokens makes the popup follow the active theme. ponytail: one rule,
   no bespoke listbox; swap in a themed popup only if the UA stops honoring it. */
.integration select option{background-color:var(--surface);color:var(--foreground)}
.integration .input-row{display:flex;gap:var(--space-2)}.integration .input-row input{flex:1;width:0}.integration button{font-size:var(--type-small);min-height:var(--control-size);white-space:normal}.integration .field{margin-bottom:var(--space-4);min-width:0}.integration small{display:block;margin-top:var(--space-1);color:var(--muted-foreground);overflow-wrap:anywhere}
.integration details{border:var(--stroke) solid var(--border);border-radius:var(--radius-panel);padding:var(--space-3);background:var(--settings-card);margin:var(--space-3) 0}.integration summary{display:flex;align-items:center;min-height:var(--control-size);cursor:pointer;font-weight:var(--weight-strong)}.integration li{margin:var(--space-2) 0}.integration a{color:var(--settings-action-text);text-underline-offset:var(--space-1);overflow-wrap:anywhere}.integration details a{display:inline-flex;align-items:center;min-height:var(--control-size)}.integration .setup-status{min-height:var(--control-size);overflow-wrap:anywhere}.integration button:disabled{cursor:not-allowed;opacity:var(--settings-disabled-opacity)}
.integration .setup-actions{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:var(--space-2)}
.integration .setup-actions small{margin:0}.integration .primary{background:var(--primary);color:var(--primary-foreground);border-color:var(--primary)}
.integration .setup-card .setup-status{min-height:0}.integration .setup-card .setup-status:empty{display:none}
.integration .setup-card small[role=status]:empty{display:none}
.integration .setup-card .field-error{color:var(--destructive-text)}.integration .setup-card [aria-invalid=true]{border-color:var(--destructive-text)}
.integration .setup-card summary{display:list-item;align-content:center}
.integration .setup-target summary span{margin-inline-start:var(--space-2);color:var(--muted-foreground);font-weight:var(--weight-medium)}
@container integration (max-width:${SETTINGS_COMPACT_MAX}){.integration .setup-card{padding:var(--space-3)}.integration .setup-actions button{flex:1}}
`;

export const INTEGRATION_FORM_SCRIPT = String.raw`
function integrationNode(tag,value){const n=document.createElement(tag);if(value!==undefined)n.textContent=value;return n}
function setupSecretActions(input,label,row,signal){
  const notice=integrationNode("small");
  notice.setAttribute("role","status");
  let timer,revision=0,pending=false;
  function mask(){
    revision++;clearTimeout(timer);pending=false;
    input.type="password";notice.textContent="";
    decorateConnectionAction(eye,"Show "+label,"eye",true);
    eye.setAttribute("aria-pressed","false");
    eye.disabled=input.disabled;copy.disabled=input.disabled||!input.value;
  }
  const eye=connectionAction("Show "+label,"eye",()=>{
    if(input.type==="text"){mask();return}
    mask();input.type="text";
    decorateConnectionAction(eye,"Hide "+label,"eye-off",true);
    eye.setAttribute("aria-pressed","true");
    timer=setTimeout(mask,30000);
  },"",true);
  eye.setAttribute("aria-controls",input.id);
  const copy=connectionAction("Copy "+label,"copy",async()=>{
    if(!input.value||pending||input.disabled)return;
    mask();pending=true;
    const request=revision;
    try{
      await navigator.clipboard.writeText(input.value);
      if(request===revision)notice.textContent="Copied.";
    }catch{
      if(request===revision)notice.textContent="Copy failed. Check clipboard permissions.";
    }finally{
      if(request===revision){pending=false;timer=setTimeout(mask,3000)}
    }
  },"",true);
  input.autocapitalize="off";
  input.addEventListener("input",()=>{
    if(!input.value||pending||notice.textContent)mask();
    copy.disabled=input.disabled||!input.value;
  });
  row.addEventListener("keydown",event=>{if(event.key==="Escape")mask()});
  window.addEventListener("blur",mask,{signal});
  window.addEventListener("pagehide",mask,{signal});
  document.addEventListener("visibilitychange",()=>{if(document.hidden)mask()},{signal});
  signal.addEventListener("abort",mask,{once:true});
  row.append(eye,copy);mask();
  return {notice,mask};
}
function mountIntegrationForm(root,setup,access){
  root.replaceChildren();root.classList.add("integration");
  const token=access&&access.token,endpoint=access&&access.endpoint;
  const back=()=>{if(typeof access?.onBack==="function"){const b=integrationNode("button","← All integrations");b.type="button";b.className="back-link";b.addEventListener("click",access.onBack);root.append(b)}};back();
  if(!token||!endpoint){
    const message=integrationNode("p","The chat host did not deliver matching private setup authorization. Reopen the form or use the browser. Never paste a credential into chat.");
    message.setAttribute("role","status");
    root.append(integrationNode("h2","Secure form unavailable"),message);
    if(access?.onReopen){
      const retry=integrationNode("button","Reopen secure setup");
      retry.type="button";retry.className="primary";
      retry.addEventListener("click",async()=>{
        retry.disabled=true;
        try{await access.onReopen()}catch{message.textContent="Could not reopen setup. Open Integrations in the browser and select the same connection."}
        finally{retry.disabled=false}
      });
      root.append(retry);
    }
    if(access?.openBrowser){
      const browser=integrationNode("button","Open Integrations in browser");
      browser.type="button";browser.addEventListener("click",()=>access.openBrowser());root.append(browser);
    }
    return()=>{root.replaceChildren();root.classList.remove("integration")};
  }
  const convexDeployment=setup.provider==="convex"&&setup.method==="deployment";
  root.classList.add("setup-mounted");
  const card=integrationNode("section"),header=integrationNode("header"),heading=integrationNode("h2","Connect "+setup.title),identity=integrationNode("div");
  card.className="setup-card";header.className="setup-header";heading.tabIndex=-1;
  const path=typeof PROVIDER_ICON_PATHS!=="undefined"&&PROVIDER_ICON_PATHS[setup.provider];
  if(path){
    const namespace="http://www.w3.org/2000/svg",mark=document.createElementNS(namespace,"svg"),shape=document.createElementNS(namespace,"path");
    mark.setAttribute("viewBox","0 0 24 24");mark.setAttribute("aria-hidden","true");shape.setAttribute("d",path);mark.append(shape);header.append(mark);
  }
  identity.append(heading,integrationNode("p",[setup.user,setup.connection].filter(Boolean).join(" / ")));
  header.append(identity);card.append(header);root.append(card);
  const form=integrationNode("form");form.autocomplete="off";form.setAttribute("action","#");
  let status=null;
  function link(url,label){const a=integrationNode("a",label);try{const u=new URL(url);if(u.protocol!=="https:")return integrationNode("span",label);a.href=u.href}catch{return integrationNode("span",label)}a.target="_blank";a.rel="noopener noreferrer";if(typeof access.openLink==="function")a.addEventListener("click",e=>{e.preventDefault();Promise.resolve(access.openLink(a.href)).catch(()=>{if(status)status.textContent="The host could not open this reference. Open the provider dashboard in your browser."})});return a}
  const inputs=[],abort=new AbortController();
  for(const f of setup.fields){
    const wrap=integrationNode("div"),label=integrationNode("label"),row=integrationNode("div"),input=integrationNode("input");
    label.append(document.createTextNode(f.label+(f.required&&!f.stored?" *":"")));
    for(const item of Array.isArray(f.links)?f.links:[]){const source=link(item.url,item.label||"Official source");source.className="field-source";label.append(source)}
    wrap.className="field";row.className="input-row";input.id="setup-"+f.key;label.htmlFor=input.id;input.type=f.secret?"password":"text";input.autocomplete="off";input.spellcheck=false;input.maxLength=setup.environment?8192:4096;input.required=f.required&&!f.stored;input.placeholder=f.stored?"Already stored, leave blank to keep":(f.placeholder||"");
    const help=integrationNode("small",f.description),feedback=integrationNode("small");
    help.id=input.id+"-help";feedback.id=input.id+"-error";feedback.className="field-error";feedback.setAttribute("aria-live","polite");feedback.hidden=true;
    input.setAttribute("aria-describedby",help.id);row.append(input);
    const actions=f.secret?setupSecretActions(input,f.label,row,abort.signal):null;
    inputs.push({key:f.key,input,help,feedback,actions});
    wrap.append(label,row,help,feedback);
    if(actions)wrap.append(actions.notice);
    if(convexDeployment&&f.key==="deploymentName"){
      const target=integrationNode("details"),label=integrationNode("summary","Deployment name");
      target.className="setup-target";label.append(integrationNode("span",f.stored?"Saved for this connection":"Inferred from the key"));
      target.append(label,wrap);form.append(target);
    }else form.append(wrap);
  }
  const configurationOnly=setup.provider==="google-oauth-app";
  const save=integrationNode("button",setup.environment?"Save environment secret":configurationOnly?"Save OAuth app configuration":"Verify & save");
  status=integrationNode("p");status.className="setup-status";status.setAttribute("role","status");
  save.type="button";save.className="primary";
  const actions=integrationNode("div"),attempts=integrationNode("small");actions.className="setup-actions";attempts.setAttribute("role","status");
  const reopen=integrationNode("button",access.onReopen?"Reopen secure setup":"Open Integrations in browser");
  reopen.type="button";reopen.className="primary";reopen.hidden=true;actions.append(attempts,save,reopen);form.append(status,actions);
  const guide=integrationNode("details"),summary=integrationNode("summary",setup.environment?"Before you save":"How to get this credential"),steps=integrationNode("ol");guide.append(summary);
  if(configurationOnly&&setup.redirectUri)guide.append(integrationNode("p","Register this exact authorized redirect URI in Google Cloud:"),integrationNode("small",setup.redirectUri));
  guide.append(link(setup.guidance.url,"Open official provider dashboard"));for(const text of setup.guidance.steps)steps.append(integrationNode("li",text));guide.append(steps,link(setup.guidance.reference,"Official documentation"));
  const storage=integrationNode("details");storage.append(integrationNode("summary","Storage and privacy"),integrationNode("p",setup.store),integrationNode("p",setup.environment?"This form expires in 10 minutes. It permits one write to the destination shown.":"The form expires after 10 minutes and closes after a successful save. Existing keys are never displayed. Blank fields keep existing values. If a key was shared publicly, revoke it at its provider."));
  card.append(form,guide,storage);heading.focus({preventScroll:true});
  let used=false;
  function remaining(count){
    if(!Number.isInteger(count)||count<0)return;
    attempts.textContent=count===1?"1 validation attempt left":count+" validation attempts left";
  }
  function showError(message,key){
    const field=inputs.find(f=>f.key===key);
    status.textContent=field?"":message;
    for(const entry of inputs){
      const invalid=field===entry;
      const disclosure=invalid&&entry.input.closest("details");if(disclosure)disclosure.open=true;
      entry.feedback.hidden=!invalid;entry.feedback.textContent=invalid?message:"";
      entry.input.setAttribute("aria-invalid",String(invalid));
      entry.input.setAttribute("aria-describedby",entry.help.id+(invalid?" "+entry.feedback.id:""));
    }
  }
  function closeFields(){used=true;save.disabled=true;inputs.forEach(f=>{f.input.value="";f.input.disabled=true;f.actions?.mask()})}
  function expire(message){
    closeFields();status.textContent=message;attempts.textContent="";save.hidden=true;
    reopen.hidden=!(access.onReopen||access.openBrowser);
  }
  reopen.addEventListener("click",async()=>{
    if(!access.onReopen){access.openBrowser?.();return}
    reopen.disabled=true;status.textContent="Opening secure setup…";
    try{await access.onReopen(abort.signal)}catch{
      if(!abort.signal.aborted)status.textContent="Sign in to MSO as Owner and reopen setup from this connection.";
    }finally{reopen.disabled=false}
  });
  remaining(setup.remainingAttempts);
  const timer=setTimeout(()=>expire("Setup expired. Reopen secure setup."),Math.max(0,setup.expiresAt-Date.now()));
  form.addEventListener("submit",e=>e.preventDefault());
  form.addEventListener("keydown",e=>{if(e.key==="Enter"&&e.target instanceof HTMLInputElement){e.preventDefault();save.click()}});
  save.addEventListener("click",async e=>{
    e.preventDefault();if(used||save.disabled)return;
    if(setup.expiresAt<=Date.now()){clearTimeout(timer);expire("Setup expired. Reopen secure setup.");return}
    if(!form.reportValidity())return;
    inputs.forEach(f=>f.actions?.mask());
    save.disabled=true;showError(configurationOnly?"Saving app configuration…":"Checking provider access…");
    const values={};for(const f of inputs)if(f.input.value)values[f.key]=setup.environment?f.input.value:f.input.value.trim();
    try{
      const response=await fetch(endpoint,{method:"POST",credentials:"omit",cache:"no-store",referrerPolicy:"no-referrer",headers:{"Content-Type":"application/json",Authorization:"Bearer "+token},body:JSON.stringify({action:"save",values}),signal:AbortSignal.any([abort.signal,AbortSignal.timeout(45000)])});
      const data=await response.json();
      if(!response.ok){
        const message=typeof data.message==="string"?data.message:"MSO could not save this credential. Check the fields and try again.";
        if(response.status===401||response.status===409||data.remainingAttempts===0){
          clearTimeout(timer);expire(message+(data.remainingAttempts===0&&data.error==="credential_validation_failed"?" Reopen setup for more attempts.":""));
        }else{remaining(data.remainingAttempts);showError(message,data.field)}
        return;
      }
      closeFields();clearTimeout(timer);attempts.textContent="";save.textContent="Saved";
      status.textContent=setup.environment?"Environment secret saved at the provider.":
        configurationOnly?"OAuth app configuration saved. Authorize the Google account separately.":
        data.verified?"Verified and saved in MSO.":"Saved in MSO. Verification is separate for this credential.";
    }catch{if(!abort.signal.aborted&&!used)showError("Could not reach MSO. Check your connection and try again.")}
    finally{if(!used)save.disabled=false;for(const key of Object.keys(values))delete values[key]}
  });
  return()=>{abort.abort();clearTimeout(timer);inputs.forEach(f=>{f.input.value=""});root.replaceChildren();root.classList.remove("integration","setup-mounted")};
}
`;
