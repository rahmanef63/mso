// Run with bun scripts/managed-apps-hybrid.fixture.mjs /path/to/mso-shell-host
// All browser, device, runtime and transport state is synthetic and ephemeral.
import assert from 'node:assert/strict';
import http from 'node:http';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomBytes} from 'node:crypto';
assert.ok(process.argv[2]?.startsWith('/'), 'Supply an absolute path to the local Rust test executable');
for (const key of Object.keys(process.env)) {
  if (!['PATH','TMPDIR','TZ','LANG'].includes(key)) delete process.env[key];
}
const dir = mkdtempSync(join(tmpdir(), 'mso-embed-synthetic-'));
const assets=join(dir,'shell'); mkdirSync(assets);
writeFileSync(join(assets,'index.html'), '<!doctype html><body>MSO test</body>');
const app=http.createServer((req,res)=>{
  const headers = req.headers;
  if (req.url==='/blocked') {
    res.writeHead(200,{'content-type':'text/plain','x-frame-options':'DENY',
      'permissions-policy':'camera=*, clipboard-write=()', 'content-security-policy':"frame-ancestors 'none'"});
    res.end('tab only'); return;
  }
  const samples = {path:req.url, protocol:headers['x-t3-orchestration-protocol']==='2', hermes:headers['x-hermes-session-token']==='hermes-demo',
    range:headers.range, etag:headers['if-none-match'], auth:!!headers.authorization, cookie:headers.cookie === 'pref=demo'};
  res.writeHead(200,{'content-type':'application/json','set-cookie':'theme=light; Secure; Path=/','accept-ranges':'bytes'});
  res.end(JSON.stringify(samples));
});
app.listen(0,'127.0.0.1');
await once(app,'listening');
const service='http://127.0.0.1:'+app.address().port;
Object.assign(process.env,{HOME:dir,OS_DEVICE_STORE:join(dir,'fixture.json'),OS_PUBLIC_ORIGIN:'https://mso.example.test',
 NEXT_PUBLIC_MANAGED_APP_HOST_TEMPLATE:'{id}.mso.example.test',OS_SESSION_SECRET:randomBytes(32).toString('hex'),
 HERMES_DASHBOARD_URL:service,T3_DASHBOARD_URL:service,OPENCLAW_DASHBOARD_URL:service, OS_MCP_ENABLED:'0', CAMOUFOX_VIEWER_ORIGIN:'https://viewer.example.test/', N8N_PUBLIC_URL:'https://flow.example.test/editor'});
const source=process.cwd();
const {createMsoHttpServer}=await import(source+'/scripts/server.mjs');
const {dispatchMsoRequest}=await import(source+'/lib/http/router.ts');
const {approveDevice,currentSessionPolicy,invalidateDeviceSessions}=await import(source+'/lib/auth/device-store.ts');
const {createManagedAppTicket}=await import(source+'/lib/managed-apps/session.ts');
const {getManagedAppDefinition}=await import(source+'/lib/managed-apps/catalog.ts');
const id='b'.repeat(32);
await approveDevice(id,'Synthetic','owner');
const policy=await currentSessionPolicy('host'),now=Date.now();
const fake={device_id:id,issued_at:now,expires_at:now+60000,cookie_scope:policy.scope,cookie_epoch:policy.epoch};
const upstream=createMsoHttpServer({dispatch:dispatchMsoRequest});
upstream.listen(0,'127.0.0.1');
await once(upstream,'listening');
const port=upstream.address().port;
const rust=spawn(process.argv[2],['--assets',assets,'--api-origin','http://127.0.0.1:'+port,'--port','0','--no-native-session','--no-native-metrics'],{stdio:['ignore','pipe','inherit']});
const first=String((await once(rust.stdout,'data'))[0]);
const hybrid=Number(first.match(/127\.0\.0\.1:(\d+)/)[1]);
function read(port,app,path,headers={},method='GET'){
  const host=app?app+'.mso.example.test':'mso.example.test';
  return new Promise((resolve,reject)=>{
    const req=http.request({hostname:'127.0.0.1',port,path,method,agent:false,headers:{host,'x-forwarded-proto':'https',...headers}},res=>{
      const chunks=[];res.on('data',c=>chunks.push(c));res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,body:Buffer.concat(chunks).toString()}));
    });req.setTimeout(4000,()=>req.destroy(new Error('timeout')));req.on('error',reject);req.end();
  });
}
const results={};
try {
for(const [label,dest] of [['bun',port],['rust',hybrid]]){
 const r=results[label]={};
 for(const key of ['hermes','openclaw','9router','orca','t3','n8n']){
  const h=key+'.mso.example.test';
  const ticket=createManagedAppTicket(key,fake,process.env.OS_SESSION_SECRET);
  const authPath='/__mso_app_auth';
  const auth={origin:'https://'+h,'sec-fetch-site':'same-origin',authorization:'Bearer '+ticket};
  const nav=await read(dest,key,'/',{'sec-fetch-dest':'iframe'});
  const js=await read(dest,key,'/__mso_app_bootstrap.js');
  const deny=await read(dest,key,'/');
  const exchange=await read(dest,key,authPath,auth,'POST');
  const crossed=await read(dest,key,authPath,{...auth,origin:'https://other.example.test','sec-fetch-site':'cross-site'},'POST');
  const row=r[key]={frame:nav.status,script:js.status,unauthorized:deny.status,exchange:exchange.status,scoped:(exchange.headers['set-cookie']??[]).some(s=>s.startsWith('__Host-mso-managed-app=') && s.includes('Path=/') && s.includes('SameSite=Strict') && s.includes('HttpOnly')&&s.includes('Secure')&&!s.includes('Domain=')),crossed:crossed.status,csp:nav.headers['content-security-policy']?.includes('frame-ancestors https://mso.example.test')};
  assert.deepEqual(row,{frame:200,script:200,unauthorized:401,exchange:204,scoped:true,crossed:403,csp:true});
  const appCookie=exchange.headers['set-cookie'][0].split(';')[0];
  const repeat=await read(dest,key,'/?__mso_app_launch=1',{'sec-fetch-dest':'iframe',cookie:appCookie});
  assert.equal(repeat.status,200);
  assert.ok(repeat.body.includes('__mso_app_bootstrap.js'));
  const dup=await read(dest,key,'/',{cookie:appCookie+'; '+appCookie});
  assert.equal(dup.status,401);
  row.secondOpen=true;row.duplicateRejected=true;
  if(['t3','hermes'].includes(key)){
   if(getManagedAppDefinition(key).dashboardUrl!==service) throw Error('fixture URL mismatch for '+key);
   const asset=await read(dest,key,'/asset.js?fixture=1',{'cookie':appCookie+'; session=ignore; __Host-mapp_'+key+'_pref=demo; __Host-mapp_other_bad=deny','x-t3-orchestration-protocol':'2','x-hermes-session-token':'hermes-demo','range':'bytes=0-8','if-none-match':'"v1"','authorization':'Bearer dummy'});
   row.usedExchange=!!exchange.headers['set-cookie'];row.asset=asset.status;
   if(asset.status===200) row.transport=JSON.parse(asset.body);
   row.appCookie=asset.headers['set-cookie']?.[0]?.startsWith('__Host-mapp_'+key+'_theme=')??false;
   row.range=asset.headers['accept-ranges']==='bytes';
   assert.equal(row.asset,200);
   assert.equal(row.appCookie,true);
   assert.equal(row.range,true);
   assert.deepEqual(row.transport,{path:'/asset.js?fixture=1',protocol:key==='t3',hermes:key==='hermes',
     range:'bytes=0-8',etag:'"v1"',auth:false,cookie:true});
   const denied=await read(dest,key,'/blocked',{cookie:appCookie});
   assert.equal(denied.headers['x-frame-options'],'DENY');
   assert.ok(denied.headers['content-security-policy'].includes("frame-ancestors 'none'"));
   assert.ok(denied.headers['permissions-policy'].includes('camera=()'));
   assert.ok(denied.headers['permissions-policy'].includes('clipboard-write=()'));
   row.framingDenied=true;
   row.other=(await read(dest,key==='t3'?'hermes':'t3','/',{cookie:appCookie})).status;
   assert.equal(row.other,401);
  }
 }
}
const sc=(await read(hybrid,'','/')).headers['content-security-policy'];
results.shellFrame=sc?.split(';').map(x=>x.trim()).find(x=>x.startsWith('frame-src'))||'default-src';
const revoked=createManagedAppTicket('hermes',fake,process.env.OS_SESSION_SECRET);
await invalidateDeviceSessions(id);
results.revoked=(await read(hybrid,'hermes','/__mso_app_auth',{origin:'https://hermes.mso.example.test','sec-fetch-site':'same-origin',authorization:'Bearer '+revoked},'POST')).status;
assert.equal(results.revoked,401);
assert.deepEqual(results.rust,results.bun);
for(const name of ['https://app.t3.codes','https://flow.example.test','https://viewer.example.test']){
  assert.ok(results.shellFrame.split(' ').includes(name));
}
console.log(JSON.stringify(results));
}finally{rust.kill();app.close();upstream.close();rmSync(dir,{recursive:true,force:true})}
