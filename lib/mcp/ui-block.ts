import { MSO_LOGO_SVG } from "@/lib/presentation/logo";
import { widgetResourceMeta } from "./ui-config";
import { compactUiBridgeScript, MSO_COMPACT_STYLE } from "./ui-compact-bridge";
import { MSO_WIDGET_THEME_SCRIPT, MSO_WIDGET_TOKENS } from "./ui-widget-tokens";

export const MSO_BLOCK_URI = "ui://mso/block-v6.html";
const MIME = "text/html;profile=mcp-app";

const html = String.raw`<meta charset="utf-8"><main class="mso-block" aria-live="polite">
<style>
${MSO_WIDGET_TOKENS}
*{box-sizing:border-box}html,body{margin:0;min-width:0;background:transparent;color:var(--text)}body{padding:7px;font-family:var(--font-body)}.card{position:relative;overflow:hidden;border:1px solid var(--sep-strong);border-radius:var(--radius);background:var(--surface);box-shadow:var(--shadow-pop)}.card::before{content:"";display:block;height:3px;background:var(--os-accent)}.head{display:flex;align-items:flex-start;gap:10px;padding:11px 12px 9px}.mark{display:grid;width:30px;height:30px;flex:0 0 30px;place-items:center;border-radius:6px;background:var(--text);color:var(--surface);font-family:var(--font-display);font-size:12px;font-weight:800;letter-spacing:-.03em}.mark svg{display:block;width:100%;height:100%}.copy{min-width:0;flex:1}.eyebrow{font-family:var(--font-mono);font-size:8px;font-weight:650;letter-spacing:.11em;text-transform:uppercase;color:var(--text-dim)}h2{margin:2px 0 0;font-family:var(--font-display);font-size:13px;font-weight:720;letter-spacing:-.026em;line-height:1.3}.description{margin:4px 0 0;font-size:10px;line-height:1.45;color:var(--text-dim);overflow-wrap:anywhere}.status{flex:0 0 auto;border:1px solid var(--sep-strong);border-radius:999px;background:var(--field);padding:4px 7px;font-family:var(--font-mono);font-size:8px;font-weight:700;letter-spacing:.06em;text-transform:uppercase}.status.pending{border-color:color-mix(in srgb,var(--os-accent) 45%,var(--sep));background:color-mix(in srgb,var(--os-accent) 8%,var(--surface))}.status.success{border-color:color-mix(in srgb,var(--success) 48%,var(--sep));background:color-mix(in srgb,var(--success) 8%,var(--surface))}.status.warning{border-color:color-mix(in srgb,var(--warning) 52%,var(--sep));background:color-mix(in srgb,var(--warning) 9%,var(--surface))}.status.error{border-color:color-mix(in srgb,var(--destructive-text) 48%,var(--sep));background:color-mix(in srgb,var(--destructive-text) 8%,var(--surface))}.section{border-top:1px solid var(--sep);padding:9px 12px}.section-title{margin:0 0 7px;font-family:var(--font-mono);font-size:8px;font-weight:650;letter-spacing:.1em;text-transform:uppercase;color:var(--text-dim)}.checks,.outputs{display:grid;gap:5px}.check,.output{display:grid;grid-template-columns:auto minmax(0,1fr) auto;align-items:center;gap:7px;min-height:27px}.dot{width:7px;height:7px;border-radius:50%;background:var(--text-faint)}.dot.info{background:var(--info)}.dot.pass{background:var(--success)}.dot.warn{background:var(--warning)}.dot.fail{background:var(--destructive-text)}.check strong,.output strong{min-width:0;font-size:10px}.detail,.value{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:9px;color:var(--text-dim)}.fields{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}.field{min-width:0}.field.full{grid-column:1/-1}.field label{display:block;margin-bottom:4px;font-size:9px;font-weight:650}.required{color:var(--destructive-text)}input,textarea{width:100%;min-height:34px;border:1px solid var(--sep-strong);border-radius:8px;background:var(--field);color:var(--text);caret-color:var(--os-accent);padding:7px 8px;font:inherit;font-size:10px;outline:none}input::placeholder,textarea::placeholder{color:var(--text-faint)}textarea{min-height:72px;resize:vertical}input:focus,textarea:focus{border-color:var(--os-accent);box-shadow:0 0 0 2px color-mix(in srgb,var(--os-accent) 17%,transparent)}.boolean{display:flex;min-height:34px;align-items:center;gap:7px;border:1px solid var(--sep-strong);border-radius:8px;padding:7px 8px;background:var(--field);font-size:10px}.boolean input{width:15px;min-height:15px;margin:0;accent-color:var(--os-accent)}.readonly{min-height:34px;border:1px solid var(--sep);border-radius:8px;padding:8px;background:var(--inset);font-size:10px;overflow-wrap:anywhere}.actions{display:flex;align-items:center;justify-content:flex-end;gap:6px;flex-wrap:wrap}.feedback{min-width:0;flex:1;font-size:9px;color:var(--text-dim)}button{appearance:none;min-height:32px;border:1px solid var(--sep-strong);border-radius:8px;background:transparent;color:var(--text);padding:6px 10px;font:inherit;font-size:10px;font-weight:680;cursor:pointer;transition:transform .18s cubic-bezier(.16,1,.3,1),box-shadow .18s ease,background-color .18s ease}button:hover{background:var(--hover-strong);transform:translateY(-1px)}button:active{transform:translateY(1px) scale(.99)}button.primary{border-color:var(--text);background:var(--text);color:var(--surface)}button.primary:hover{background:var(--text);box-shadow:0 8px 22px color-mix(in srgb,var(--text) 15%,transparent)}button.danger{border-color:color-mix(in srgb,var(--destructive-text) 48%,var(--sep));background:color-mix(in srgb,var(--destructive-text) 7%,var(--surface));color:var(--destructive-text)}button:disabled{cursor:default;opacity:.55;transform:none}button:focus-visible{outline:2px solid var(--os-accent);outline-offset:2px}.empty{padding:4px 0;font-size:10px;color:var(--text-dim)}@media(max-width:520px){body{padding:4px}.card{border-radius:9px}.head{padding:10px}.section{padding:8px 10px}.fields{grid-template-columns:1fr}.field.full{grid-column:auto}.actions{align-items:stretch}.feedback{width:100%;flex-basis:100%}button{flex:1}}
${MSO_COMPACT_STYLE}
</style>
<section class="card" aria-label="MSO interaction block">
  <header class="head">
    <div class="mark" aria-hidden="true">${MSO_LOGO_SVG}</div>
    <div class="copy"><div class="eyebrow" id="kind">Action</div><h2 id="title">MSO block</h2><p class="description" id="description" hidden></p></div>
    <span class="status neutral" id="status">Ready</span>
  </header>
  <section class="section" id="checks-section" hidden><h3 class="section-title">Validation</h3><div class="checks" id="checks"></div></section>
  <form id="form">
    <section class="section" id="fields-section" hidden><h3 class="section-title">Input</h3><p class="description">Submitted fields go to chat. Enter keys only in private MSO setup.</p><div class="fields" id="fields"></div></section>
    <section class="section" id="outputs-section" hidden><h3 class="section-title">Output</h3><div class="outputs" id="outputs"></div></section>
    <span class="feedback" id="feedback" role="status" aria-live="polite"></span>
<footer class="section actions" id="actions-section" hidden><div class="actions" id="actions"></div></footer>
  </form>
</section>
<script>(()=>{
${MSO_WIDGET_THEME_SCRIPT}
const $=id=>document.getElementById(id);const kindEl=$("kind"),titleEl=$("title"),descriptionEl=$("description"),statusEl=$("status"),form=$("form"),feedback=$("feedback");
const checksSection=$("checks-section"),checksEl=$("checks"),fieldsSection=$("fields-section"),fieldsEl=$("fields"),outputsSection=$("outputs-section"),outputsEl=$("outputs"),actionsSection=$("actions-section"),actionsEl=$("actions");
let current=null,confirmation=null,confirmTimer=0;
const text=(value,fallback="")=>typeof value==="string"&&value.trim()?value.trim():fallback;
const scalar=value=>typeof value==="string"||typeof value==="number"||typeof value==="boolean"||value===null?value:"";
const clear=node=>{while(node.firstChild)node.removeChild(node.firstChild)};
const el=(tag,className,value)=>{const node=document.createElement(tag);if(className)node.className=className;if(value!==undefined)node.textContent=String(value);return node};
function workflowFallback(raw){if(!raw||typeof raw!=="object"||typeof raw.workflowId!=="string")return raw;return{kind:"validation",title:raw.active===false?"MSO workflow closed":"MSO workflow started",description:text(raw.intent,"Workflow orchestration continues in the background."),status:raw.active===false?"success":"pending",fields:[],checks:[],outputs:[...(raw.project?[{label:"Project",value:raw.project}]:[]),{label:"Steps",value:Number(raw.stepCount)||0}],actions:[]}}
function normalize(raw){raw=workflowFallback(raw);if(!raw||typeof raw!=="object")return null;return{kind:["validation","crud","action"].includes(raw.kind)?raw.kind:"action",title:text(raw.title,"MSO block"),description:text(raw.description,""),status:["neutral","pending","success","warning","error"].includes(raw.status)?raw.status:"neutral",fields:Array.isArray(raw.fields)?raw.fields.slice(0,20):[],checks:Array.isArray(raw.checks)?raw.checks.slice(0,20):[],outputs:Array.isArray(raw.outputs)?raw.outputs.slice(0,20):[],actions:Array.isArray(raw.actions)?raw.actions.slice(0,8):[]}}
function fieldValues(){const values=Object.create(null);for(const node of fieldsEl.querySelectorAll("[data-field-id]")){const id=node.dataset.fieldId;if(!id)continue;if(node instanceof HTMLInputElement&&node.type==="checkbox"){values[id]=node.checked;continue}if(node instanceof HTMLInputElement||node instanceof HTMLTextAreaElement){const value=node.value.slice(0,node instanceof HTMLTextAreaElement?2000:1000);if(node instanceof HTMLInputElement&&node.type==="number"&&value!==""){const parsed=Number(value);values[id]=Number.isFinite(parsed)?parsed:value}else values[id]=value}}return values}
function persist(){try{if(window.openai&&typeof window.openai.setWidgetState==="function")window.openai.setWidgetState({modelContent:"MSO block: "+(current?.title||"action"),privateContent:{},imageIds:[]})}catch(_){}}
function renderChecks(rows){clear(checksEl);checksSection.hidden=!rows.length;for(const row of rows){if(!row||typeof row!=="object")continue;const state=["pass","warn","fail","info"].includes(row.state)?row.state:"info";const item=el("div","check");item.append(el("span","dot "+state),el("strong","",text(row.label,"Check")),el("span","detail",text(row.detail,state)));checksEl.append(item)}}
function renderFields(rows){clear(fieldsEl);fieldsSection.hidden=!rows.length;rows.forEach((row,index)=>{if(!row||typeof row!=="object")return;const id=text(row.id,"field-"+index),controlId="mso-field-"+index,inputType=["text","number","email","url","textarea","boolean"].includes(row.input)?row.input:"text",editable=row.editable!==false;const wrap=el("div","field"+(inputType==="textarea"?" full":""));const label=el("label","",text(row.label,id));label.id=controlId+"-label";if(row.required===true)label.append(el("span","required"," *"));wrap.append(label);if(!editable){const value=el("div","readonly",String(scalar(row.value)));value.id=controlId;value.setAttribute("aria-labelledby",label.id);wrap.append(value);fieldsEl.append(wrap);return}let input;if(inputType==="textarea"){input=document.createElement("textarea");input.value=String(scalar(row.value)).slice(0,2000);input.maxLength=2000}else{input=document.createElement("input");input.type=inputType==="boolean"?"checkbox":inputType;if(inputType==="boolean")input.checked=Boolean(row.value);else input.value=String(scalar(row.value)).slice(0,1000);if(["text","email","url"].includes(inputType))input.maxLength=1000}input.id=controlId;label.htmlFor=controlId;input.name=id;input.dataset.fieldId=id;input.required=row.required===true;if(text(row.placeholder,""))input.placeholder=text(row.placeholder,"");if(inputType==="boolean"){const booleanWrap=el("div","boolean");booleanWrap.append(input,el("span","",text(row.placeholder,"Enabled")));wrap.append(booleanWrap)}else wrap.append(input);fieldsEl.append(wrap)})}
function renderOutputs(rows){clear(outputsEl);outputsSection.hidden=!rows.length;for(const row of rows){if(!row||typeof row!=="object")continue;const item=el("div","output");item.append(el("span","dot info"),el("strong","",text(row.label,"Result")),el("span","value",String(scalar(row.value))));outputsEl.append(item)}}
function clearConfirmation(){
  confirmation=null;window.clearTimeout(confirmTimer);
}
function resetInteraction(){
  clearConfirmation();
  for(const node of fieldsEl.querySelectorAll("input,textarea")){node.value="";if(node.type==="checkbox")node.checked=false}
}
form.addEventListener("submit",event=>event.preventDefault());
form.addEventListener("input",()=>{clearConfirmation();feedback.textContent=""});
form.addEventListener("keydown",event=>{if(event.key==="Escape"&&confirmation){clearConfirmation();feedback.textContent="Cancelled."}});
function submit(action){
  if(msoPhase!=="ready"||!action||typeof action!=="object")return;
  if((text(action.confirm,"")||action.style==="danger")&&confirmation!==action){
    clearConfirmation();confirmation=action;
    feedback.textContent=text(action.confirm,"Press the action again to confirm.");
    confirmTimer=window.setTimeout(()=>{confirmation=null;feedback.textContent=""},6000);
    return;
  }
  clearConfirmation();
  if(!form.reportValidity())return;
  const payload={actionId:text(action.id,"action"),blockKind:current.kind,values:fieldValues()};
  const prompt=text(action.prompt,"Continue with the selected MSO action.")+"\n\nMSO block submission:\n"+JSON.stringify(payload,null,2).slice(0,12000);
  return msoFollowUp(prompt);
}
function renderActions(rows){actionsSection.hidden=!rows.length;msoActions(actionsEl,rows,row=>{const button=el("button",["primary","secondary","danger"].includes(row.style)?row.style:"secondary",text(row.label,"Continue"));button.type="button";button.addEventListener("click",()=>submit(row));return button})}
// A chat form is never the place to ask for an integration credential.
function requestsCredential(field){
  const sensitive=/^(?:password|passphrase|secret|apikey|apitoken|bearertoken|privatekey|deploy(?:ment)?key|clientsecret|access(?:token|key)|refreshtoken|personalaccesstoken|pat)$/i;
  return field&&field.editable!==false&&[field.id,field.label].some(value=>sensitive.test(text(value).replace(/[ _-]/g,"")));
}
function render(raw){
  const next=normalize(raw);if(!next)return;
  if(next.fields.some(requestsCredential)){
    next.description="Open private setup in MSO Integrations to enter credentials. Do not paste a key into chat.";
    next.status="warning";next.fields=[];next.actions=[];
  }
  current=next;kindEl.textContent=next.kind;titleEl.textContent=next.title;descriptionEl.textContent=next.description;descriptionEl.hidden=!next.description;statusEl.className="status "+next.status;statusEl.textContent=next.status==="neutral"?"Ready":next.status;renderChecks(next.checks);renderFields(next.fields);renderOutputs(next.outputs);renderActions(next.actions);persist()}
function readHostOutput(){const output=window.openai&&window.openai.toolOutput;if(output)msoRender(output,true)}
${compactUiBridgeScript("MSO Block")}
window.addEventListener("openai:set_globals",()=>{applyHostTheme();readHostOutput()},{passive:true});applyHostTheme();readHostOutput();msoUiInitialize();
})();</script>
</main>`;

export const MSO_BLOCK_RESOURCE = {
  uri: MSO_BLOCK_URI,
  name: "MSO Block",
  description: "Compact validation, action, and CRUD input-output component for ChatGPT.",
  mimeType: MIME,
  text: html,
  _meta: widgetResourceMeta(
    "Compact MSO interaction block. It renders bounded text fields, validation states, outputs, and user-approved action handoffs; it never executes a mutation by itself.",
  ),
} as const;
