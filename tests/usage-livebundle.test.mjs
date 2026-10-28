import test from 'node:test';import assert from 'node:assert/strict';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
import fs from 'node:fs';
const root=process.env.SOLAR_SCOPED_BUNDLE_DIRECTORY;
test('Scoped production bundle preserves private collection and reduces dashboard polling',{skip:!root},async()=>{
 let logins=0,lists=0;
 const mf=new Miniflare(convertV4MiniflareOptions({modulesRoot:root,
 modules:[{type:'ESModule',path:root+'/d1-entry.mjs'},{type:'ESModule',path:root+'/worker.js'},{type:'ESModule',path:root+'/d1-kv.mjs'},...fs.readdirSync(root).filter(f=>f.endsWith('.pem')).map(f=>({type:'Text',path:root+'/'+f}))],
 compatibilityDate:'2026-10-12',compatibilityFlags:['nodejs_compat','global_fetch_strictly_public'],
 bindings:{FELICITY_USER:'fixture',FELICITY_PASS:'synthetic',SESSION_ENCRYPTION_KEY:'ab'.repeat(32)},d1Databases:['MCP_STORAGE'],durableObjects:{SOLAR_STORE:{className:'SolarStore',useSQLite:true}},
 serviceBindings:{ASSETS:async()=>new Response('setInterval(refresh,5000)',{headers:{'Content-Type':'text/javascript'}})},
 outboundService:async req=>{let data={};const p=new URL(req.url).pathname;
 if(p==='/userlogin'){logins++;data={token:'synthetic-token'}}
 if(p==='/plant/list_condition_plant'){lists++;data={dataList:[{id:'test',plantName:'fixture'}],total:1}}
 if(p==='/device/list_device_all_type'){lists++;data={dataList:[{deviceSn:'fixture',deviceType:'OG',plantId:'test'}],total:1}}
 if(p==='/device/get_device_snapshot')data={dataTimeStr:new Date().toLocaleString('sv-SE',{timeZone:'Africa/Lagos'}),acRInVolt:'230',emsSoc:'60',pvTotalPower:'500',acTotalOutActPower:'200'};
 return Response.json({code:200,data});}
 }));
 try{const bindings=await mf.getBindings();const stub=bindings.SOLAR_STORE.get(bindings.SOLAR_STORE.idFromName('owner'));
 const first=await (await stub.fetch('https://internal/collect',{method:'POST'})).json();assert.equal(first.ok,true);
 const second=await (await stub.fetch('https://internal/collect',{method:'POST'})).json();assert.equal(second.ok,true);
 assert.equal(logins,1);assert.equal(lists,2);
 const status=await (await stub.fetch('https://internal/status')).json();assert.ok(status.sync.collector.durationMs<18000);assert.equal(status.sync.collector.budgetLimited,false);assert.equal(status.sync.collector.snapshotSuccesses,1);assert.equal(status.sync.collector.snapshotFailures,0);
 const app=await mf.dispatchFetch('https://solar.example/app.js');assert.equal(await app.text(),'setInterval(refresh,15000)');
 assert.equal((await mf.dispatchFetch('https://solar.example/api/dashboard')).status,401);
 }finally{await mf.dispose()}
});
