/**
 * Standards-first MCP Apps bridge for compact MSO resources.
 *
 * The host-neutral ui/* postMessage protocol is authoritative. window.openai is
 * retained only as a compatibility fallback for older ChatGPT hosts.
 *
 * The embedding widget supplies render, resetInteraction, feedback and the shared theme script.
 */
export function compactUiBridgeScript(appName: string): string {
  const safeName = JSON.stringify(appName);
  return String.raw`
let msoUiConnected=false,msoUiNextId=1;
const msoUiPending=new Map();
function msoUiRequest(method,params){
  const id=msoUiNextId++;
  return new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>{msoUiPending.delete(id);reject(new Error("Host request timed out"))},10000);
    msoUiPending.set(id,{resolve,reject,timer});
    window.parent.postMessage({jsonrpc:"2.0",id,method,params},"*");
  });
}
async function msoUiSendMessage(prompt){
  if(msoUiConnected){
    return msoUiRequest("ui/message",{role:"user",content:[{type:"text",text:prompt}]});
  }
  if(window.openai&&typeof window.openai.sendFollowUpMessage==="function"){
    return window.openai.sendFollowUpMessage({prompt});
  }
  return {isError:true};
}
let msoPhase="waiting",msoLastOutput="",msoRevision=0;
const msoCard=document.querySelector("main > section");
let msoLastSize="";
function msoReportSize(){
  if(msoPhase==="closed")return;
  const padding=getComputedStyle(document.body);
  const height=Math.ceil(msoCard.getBoundingClientRect().height+parseFloat(padding.paddingTop)+parseFloat(padding.paddingBottom));
  const width=document.documentElement.clientWidth;
  const size=width+","+height;
  if(!height||size===msoLastSize)return;
  msoLastSize=size;
  if(msoUiConnected)window.parent.postMessage({jsonrpc:"2.0",method:"ui/notifications/size-changed",params:{width,height}},"*");
  else if(typeof window.openai?.notifyIntrinsicHeight==="function")window.openai.notifyIntrinsicHeight(height);
}
const msoResize=typeof ResizeObserver==="function"?new ResizeObserver(()=>requestAnimationFrame(msoReportSize)):null;
msoResize?.observe(msoCard);
function msoSetPhase(phase,notice){
  msoPhase=phase;
  const busy=phase==="sending"||phase==="loading";
  msoCard.setAttribute("aria-busy",String(busy));
  for(const node of msoCard.querySelectorAll("button,input,textarea"))node.disabled=phase!=="ready";
  if(notice!==undefined)feedback.textContent=notice;
}
function msoRender(raw,legacy=false){
  if(msoPhase==="closed"||msoPhase==="cancelled"||!raw||typeof raw!=="object")return;
  if(legacy&&msoUiConnected&&(msoPhase==="loading"||msoPhase==="failed"))return;
  const packet=raw.result??raw;
  if(packet.action!==undefined||packet.ok!==undefined){
    if(packet.ok!==true||packet.action!==${JSON.stringify(appName === "MSO List" ? "render_list" : "render_block")}||!packet.data||typeof packet.data!=="object"||Array.isArray(packet.data)){
      msoStop("failed","The host returned invalid widget data.");return;
    }
    raw=packet.data;
  }
  const key=JSON.stringify(raw);
  // A globals update may repeat the previous result while the user is typing.
  if(key===msoLastOutput||(legacy&&msoUiConnected&&msoLastOutput))return;
  msoRevision++;resetInteraction();msoLastOutput=key;
  render(raw);
  msoSetPhase("ready","");
}
function msoStop(phase,message){
  msoRevision++;resetInteraction();
  for(const request of msoUiPending.values()){
    clearTimeout(request.timer);request.reject(new Error("Interaction ended"));
  }
  msoUiPending.clear();
  msoSetPhase(phase,message);
}
async function msoFollowUp(prompt){
  if(msoPhase!=="ready")return;
  const revision=msoRevision;
  msoSetPhase("sending","Sending to chat…");
  try{
    const result=await msoUiSendMessage(prompt);
    if(revision!==msoRevision)return;
    if(result?.isError||result?.error){
      msoSetPhase("ready","The host declined the message. Review your choice in chat.");
      return;
    }
    msoSetPhase("ready","Sent to chat.");
  }catch(_){
    if(revision===msoRevision)msoSetPhase("unknown","Delivery unconfirmed. Check the conversation before trying again.");
  }
}
function msoActions(container,rows,makeButton){
  container.replaceChildren();
  let primary=false,extra;
  for(const row of rows){
    if(!row||typeof row!=="object")continue;
    const button=makeButton(row);
    if(button.classList.contains("primary")){
      if(primary)button.className="secondary";
      primary=true;
    }
    if(container.childElementCount<2){container.append(button);continue}
    if(!extra){
      extra=document.createElement("details");
      const summary=document.createElement("summary");summary.textContent="More actions";
      extra.append(summary);container.append(extra);
    }
    extra.append(button);
  }
}
function msoUiOnMessage(event){
  if(event.source!==window.parent||msoPhase==="closed")return;
  const message=event.data;
  if(!message||message.jsonrpc!=="2.0")return;
  if(!message.method&&message.id!==undefined&&msoUiPending.has(message.id)){
    const pending=msoUiPending.get(message.id);msoUiPending.delete(message.id);clearTimeout(pending.timer);
    message.error?pending.reject(new Error("Host request failed")):pending.resolve(message.result);
    return;
  }
  switch(message.method){
    case "ui/notifications/tool-input-partial":
    case "ui/notifications/tool-input":
      if(msoPhase==="loading"||msoPhase==="ready"||msoPhase==="sending")return;
      msoLastOutput="";
      msoSetPhase("loading","Waiting for the result…");
      break;
    case "ui/notifications/tool-result":
      if(msoPhase==="cancelled")return;
      if(message.params?.isError||!message.params?.structuredContent){
        msoStop("failed","Result unavailable. Check the conversation for details.");
      }else msoRender(message.params.structuredContent);
      break;
    case "ui/notifications/tool-cancelled":
      msoStop("cancelled","Cancelled. Check the current status before repeating an action.");
      break;
    case "ui/notifications/host-context-changed":
      applyHostTheme(message.params);
      break;
    case "ui/resource-teardown":
      msoStop("closed","");msoResize?.disconnect();msoCard.replaceChildren();
      window.removeEventListener("message",msoUiOnMessage);
      if(message.id!==undefined)window.parent.postMessage({jsonrpc:"2.0",id:message.id,result:{}},"*");
  }
}
async function msoUiInitialize(){
  try{
    const result=await msoUiRequest("ui/initialize",{
      protocolVersion:"2026-01-26",
      appInfo:{name:${safeName},version:"1.0.0"},
      appCapabilities:{}
    });
    if(!result||typeof result.protocolVersion!=="string")throw new Error("Invalid host initialization response");
    if(msoPhase==="closed")return;
    msoUiConnected=true;
    applyHostTheme(result.hostContext);
    window.parent.postMessage({jsonrpc:"2.0",method:"ui/notifications/initialized",params:{}},"*");
    msoLastSize="";msoReportSize();
  }catch(_){}
}
window.addEventListener("message",msoUiOnMessage,{passive:true});
`;
}


// Shared focus, status and touch targets across both compact surfaces.
export const MSO_COMPACT_STYLE = String.raw`
main [hidden]{display:none!important}
main .head{align-items:flex-start;padding:14px}
main .head h2{font-size:17px;line-height:1.3;overflow-wrap:anywhere}
main .eyebrow,main .section-title{font-size:11px;letter-spacing:.06em}
main .count,main .status,main .badge,main .meta{font-size:12px}
main .check,main .output{grid-template-columns:auto minmax(0,1fr) minmax(0,1.2fr);overflow-wrap:anywhere;font-size:13px}
main .check strong,main .output strong{font-size:13px}
main .detail,main .value{text-align:right}
main .fields{margin-top:10px}
main .field:only-child{grid-column:1/-1}
main .section{padding:12px 14px}
main .items.grid .actions{grid-column:2;justify-content:flex-start}
main .badge{max-width:100%;overflow-wrap:anywhere;white-space:normal}
main .feedback{display:block;overflow-wrap:anywhere;padding:9px 12px;font-size:13px;line-height:1.45;color:var(--text);border-top:1px solid var(--sep)}
main .feedback:empty{display:none}
main .actions{flex-wrap:wrap;min-width:0}
main .actions button,main .actions summary{font:inherit;font-size:13px;font-weight:600;min-height:36px;max-width:100%;min-width:0;overflow-wrap:anywhere}
main .actions button:focus-visible,main .actions summary:focus-visible{outline:2px solid var(--os-accent);outline-offset:2px}
main .actions details{flex-basis:100%;min-width:0;text-align:right}
main .actions summary{cursor:pointer;align-content:center}
main .actions details button{margin:3px}
main .actions button:disabled{opacity:.6;cursor:default}
main .description,main .subtitle,main .detail,main .value,main .field label,main .title{font-size:13px}
main .title-row{flex-wrap:wrap}
main .title,main .subtitle{white-space:normal;overflow-wrap:anywhere}
main .field input:not([type=checkbox]),main .field textarea,main .filter input{font-size:14px;min-height:36px}
@media(max-width:560px),(pointer:coarse){
  main .actions button,main .actions summary,main .filter input,main .field input:not([type=checkbox]){min-height:44px}
  main .filter input,main .field input,main .field textarea{font-size:16px}
}
@media(prefers-reduced-motion:reduce){main button{transition:none}main button:hover,main button:active{transform:none}}
`;
