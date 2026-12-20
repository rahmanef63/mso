import { INTEGRATION_FORM_SCRIPT } from "@/lib/infra/setup-ui";
import { CONNECTION_MANAGER_SCRIPT } from "@/lib/infra/connection-ui";
import { connectionCatalog } from "@/lib/infra/connection-registry";
import { MSO_ORIGIN } from "./ui-config";
export const MSO_PAGE_INTEGRATIONS_SCRIPT=String.raw`
${INTEGRATION_FORM_SCRIPT}
${CONNECTION_MANAGER_SCRIPT}
const INTEGRATION_ENDPOINT=${JSON.stringify(MSO_ORIGIN+"/api/integrations/setup")};
const INTEGRATION_BROWSER=${JSON.stringify(MSO_ORIGIN+"/integrations")};
const INTEGRATION_CATALOG=${JSON.stringify(connectionCatalog()).replace(/</g,"\\u003c")};
let integrationAccess=null,integrationSelection={};
function privateIntegrationMeta(raw,key,depth=0){if(!raw||typeof raw!=="object"||depth>5)return null;if(raw[key])return raw[key];for(const k of ["_meta","result","mcp_tool_result","call_tool_result"]){const found=privateIntegrationMeta(raw[k],key,depth+1);if(found)return found}return null}
// Never let metadata left over from a previous tool call authorize a new form.
function integrationFormAccess(result,setup){
  if(!setup||typeof setup.formId!=="string"||!setup.formId)return null;
  for(const raw of [result,window.openai?.toolResponseMetadata]){
    const access=privateIntegrationMeta(raw,"integrationSetup");
    if(access?.formId===setup.formId&&typeof access.token==="string"&&/^[A-Za-z0-9_-]{43}$/.test(access.token)&&access.endpoint===INTEGRATION_ENDPOINT)
      return {token:access.token,endpoint:access.endpoint};
  }
  return null;
}
async function requestIntegrationSetup(args){
  const {response}=await integrationTool("integration_setup_open",args);
  const setup=unbox(response)?.setup;
  if(!setup||setup.environment||["provider","user","connection","method"].some(key=>args[key]&&setup[key]!==args[key]))
    throw new Error("The setup response does not match this connection. Open Integrations in MSO.");
  if(!acceptPageResult(response))throw new Error("The host did not return a valid setup Page. Use Open in MSO or refresh this connector.");
}
function openIntegrationReference(url){if(hostConnected)return rpcRequest("ui/open-link",{url});if(window.openai?.openExternal)return window.openai.openExternal({href:url,redirectUrl:false});return rpcRequest("ui/open-link",{url})}
async function integrationTool(name,args){
  const response=await rpcCall(name,args);if(response?.isError||response?.error){const e=new Error("Integration action unavailable or rejected. Check permissions, or refresh the MSO connector's tools.");throw e}
  const out=unbox(response);return{response,data:out?.result??out};
}
function renderIntegrations(){
  const back=()=>{integrationAccess=null;lastOutputKey="";current={route:"/integrations",kind:"integrations",title:"Integrations",openPath:"/integrations",catalog:[]};render()};
  if(current.setup){
    const {user,provider,connection,method,environment}=current.setup;
    // Environment writes require a separately confirmed destination. Never repeat them here.
    const onReopen=environment?undefined:()=>requestIntegrationSetup({user,provider,connection,method});
    viewCleanup=mountIntegrationForm(body,current.setup,{...integrationAccess,onBack:back,onReopen,
      openLink:openIntegrationReference,openBrowser:()=>openIntegrationReference(INTEGRATION_BROWSER)})||(()=>{});
    return;
  }
  const bridge={openTransferBrowser:()=>openIntegrationReference(INTEGRATION_BROWSER+"?transfer=1"),openAiProviders:()=>openIntegrationReference(INTEGRATION_BROWSER+"?section=ai-providers"),remember:s=>integrationSelection=s,openLink:openIntegrationReference,
    query:async args=>(await integrationTool("integration_query",args)).data,
    manage:async args=>{const{response,data}=await integrationTool("integration_manage",args);const meta=privateIntegrationMeta(response,"integrationAuthorization")||privateIntegrationMeta(window.openai?.toolResponseMetadata,"integrationAuthorization");return{...data,...(meta?.url?{privateUrl:meta.url}:{})}},
    projectMcp:async args=>(await integrationTool("project_mcp_manage",args)).data,
    execute:async args=>(await integrationTool("integration_execute",args)).data,
    openSetup:requestIntegrationSetup,
  };
  viewCleanup=mountConnectionManager(body,INTEGRATION_CATALOG,bridge,{...integrationSelection,snapshot:current.integrations});
}
`;
