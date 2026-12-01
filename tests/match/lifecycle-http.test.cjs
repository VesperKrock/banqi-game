const test=require('node:test'),assert=require('assert/strict'),{randomUUID}=require('crypto'),deps=require('../foundation/deps.cjs');
test('Lifecycle endpoint verifies JWT identity, strict commands and service-only routing',async()=>{
 const {withSupabase}=deps('@supabase/server'),{generateKeyPair,exportJWK,SignJWT}=deps('jose'),{createMatchHandler}=await import('../../supabase/functions/banqi-match/handler.mjs');
 const {publicKey,privateKey}=await generateKeyPair('ES256'),uid=randomUUID(),url='https://unit.supabase.co',calls=[];
 const wrapper=(config,handler)=>withSupabase(config,(r,ctx)=>handler(r,{authMode:ctx.authMode,userClaims:ctx.userClaims,supabaseAdmin:{rpc:async(name,args)=>{calls.push({name,args});return {data:{ok:true,match:null}};}}}));
 const handler=createMatchHandler(wrapper,{url,env:{url,publishableKeys:{default:'sb_publishable_test'},secretKeys:{},jwks:{keys:[{...await exportJWK(publicKey),kid:'test'}]}}});
 const jwt=await new SignJWT({role:'authenticated'}).setSubject(uid).setIssuer(url+'/auth/v1').setAudience('authenticated').setExpirationTime('2m').setProtectedHeader({alg:'ES256',kid:'test'}).sign(privateKey);
 const invoke=(body,token=jwt)=>handler(new Request(url+'/match',{method:'POST',headers:{'content-type':'application/json',origin:'https://vesperkrock.github.io',apikey:'sb_publishable_test',authorization:'Bearer '+token},body:JSON.stringify(body)}));
 const command={op:'resign',roomId:randomUUID(),requestId:randomUUID(),baseVersion:0};
 for(const op of ['resign','dismiss']){assert.equal((await invoke({...command,op})).status,200);assert.deepEqual(calls.at(-1),{name:'banqi_match_lifecycle',args:{p_uid:uid,p_command:{...command,op}}});}
 const n=calls.length;for(const extra of [{winner:1},{player:0},{state:{}},{result:{}},{baseVersion:-1}])assert.equal((await invoke({...command,...extra})).status,400);
 assert.equal((await invoke(command,'bad')).status,401);assert.equal(calls.length,n);
 assert.equal((await invoke({op:'getMine'})).status,200);assert.equal(calls.at(-1).name,'banqi_match_find');
});
