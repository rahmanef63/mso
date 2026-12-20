/** Browser-only controls embedded alongside integrationNode in the private setup page. */
export const SETUP_SECRET_ACTIONS = String.raw`
function setupSecretActions(input,label,row,signal,openBrowser){
  const notice=integrationNode("small");
  notice.setAttribute("role","status");
  let timer,revision=0,pending=false;
  const external=integrationNode("button","Open Integrations in MSO");
  external.type="button";external.hidden=true;
  external.addEventListener("click",async()=>{
    const request=revision;
    external.disabled=true;
    try{
      const result=await openBrowser();
      if(result?.isError)throw new Error("Unavailable");
    }catch{
      if(request===revision)notice.textContent="Open MSO in your browser and select Integrations.";
    }finally{if(request===revision)external.disabled=false}
  },{signal});
  function mask(){
    revision++;clearTimeout(timer);pending=false;
    external.hidden=true;external.disabled=false;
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
      if(request===revision){
        external.hidden=typeof openBrowser!=="function";
        notice.textContent=external.hidden?"Copy failed. Check clipboard permissions.":"Copy failed. This host restricts the clipboard. Your draft stays here.";
      }
    }finally{
      if(request===revision){pending=false;if(external.hidden)timer=setTimeout(mask,3000)}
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
  return {notice,mask,external};
}
`;
