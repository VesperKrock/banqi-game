// New Quiet Sync security/usage gate only. Reuse three pre-existing QA profiles.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{createHash,randomUUID}=require('node:crypto');
const launch=require('../helpers/chrome.cjs'),{createClient}=require('../foundation/deps.cjs')('@supabase/supabase-js');
const delay=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
  assert.ok(process.argv.includes('--live'));const report={result:'PARTIAL',checks:[],newUsers:0,measurements:{},sourceHashes:{}};
  const file='.local-qa/r5-02b-quiet-sync/live-'+Date.now()+'.json',browsers=[],clients=[];
  const save=()=>fs.writeFileSync(file,JSON.stringify(report,null,2));
  const check=(name,value)=>{assert.ok(value,name);report.checks.push(name);save();};
  for(const f of ['js/online-auth.mjs','js/online-sync.mjs','js/online-match.mjs','js/online-rooms.mjs','js/online-lobby.mjs','supabase/migrations/20261127000100_quiet_sync.sql','supabase/migrations/20261127000200_quiet_auth_probe.sql'])report.sourceHashes[f]=createHash('sha256').update(fs.readFileSync(f)).digest('hex');
  const {SUPABASE_URL:url,SUPABASE_PUBLISHABLE_KEY:key}=await import('../../js/online-config.mjs');
  const prior=JSON.parse(fs.readFileSync('.local-qa/r5-01/live-browsers-1795585610306.json','utf8'));
  const navigate=async(b,url)=>{const loaded=b.waitForEvent('Page.loadEventFired');await b.send('Page.navigate',{url});await loaded;};
  const wait=(b,c)=>b.evaluate(`new Promise((resolve,reject)=>{const start=performance.now();function poll(){if(${c})return resolve();if(performance.now()-start>8500)return reject(Error('Wait: '+${JSON.stringify(c)}));setTimeout(poll,40);}poll();})`);
  const invoke=(i,method,body)=>browsers[i].evaluate(`import('./js/online-auth.mjs').then(m=>m.onlineAuth.${method}(${JSON.stringify(body)}))`);
  const lobby=(i,action,extra={})=>invoke(i,'roomAction',{action,...(action==='getMine'?{}:{requestId:randomUUID()}),...extra});
  const newClient=async token=>{const c=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}});clients.push(c);await c.realtime.setAuth(token);return c;};
  const subscribe=async(c,topic,privateChannel=true)=>{
    const messages=[],channel=c.channel(topic,{config:{private:privateChannel,broadcast:{ack:true}}}).on('broadcast',{event:'changed'},m=>messages.push(m.payload));
    let reason;const status=await new Promise(resolve=>{const timer=setTimeout(()=>resolve('TIMEOUT'),7500);channel.subscribe((s,e)=>{if(['SUBSCRIBED','CHANNEL_ERROR','TIMED_OUT'].includes(s)){reason=e?.message;clearTimeout(timer);resolve(s);}});});
    report.subscriptions??=[];report.subscriptions.push({status,reason});save();
    return {channel,messages,status};
  };
  try{
    const tokens=[],ids=[];
    for(let i=0;i<3;i++){
      const dir=prior.profiles[i],profilePath=path.join(dir,fs.readdirSync(dir).find(n=>n.startsWith('profile-')));
      const b=await launch({suite:'quiet-live-'+i,port:i===0?8080:0,profilePath});browsers.push(b);await navigate(b,'http://127.0.0.1:8080/');
      check('Reuse saved QA identity '+i,await b.evaluate(`!!localStorage.getItem('banqi-online-auth-v1')`));
      ids.push(await b.evaluate(`import('./js/online-auth.mjs').then(m=>m.onlineAuth.ensureIdentity()).then(u=>u.id)`));
      tokens.push(await b.evaluate(`JSON.parse(localStorage.getItem('banqi-online-auth-v1')).access_token`));
    }
    check('Three independent existing users',new Set(ids).size===3);
    const room=(await lobby(0,'getMine')).room??(await lobby(0,'create')).room;report.roomId=room.roomId;
    const resumed=process.argv.includes('--resume-sync');
    if(resumed){const croom=(await lobby(2,'getMine')).room;if(croom?.roomId===room.roomId)await lobby(2,'leave',{roomId:room.roomId,revision:croom.revision});}
    if(!(await lobby(1,'getMine')).room)await lobby(1,'join',{code:room.code});
    const topic=(i,rid=room.roomId)=>'banqi:'+createHash('sha256').update(rid+':'+ids[i]).digest('hex');
    const A=await newClient(tokens[0]),B=await newClient(tokens[1]),C=await newClient(tokens[2]);
    report.membershipProbe=await Promise.all([0,1].map(async i=>{const r=await fetch(url+'/rest/v1/rpc/banqi_sync_allowed',{method:'POST',headers:{apikey:key,Authorization:'Bearer '+tokens[i],'Content-Type':'application/json'},body:JSON.stringify({p_topic:topic(i)})});return {status:r.status,allowed:await r.json()};}));save();
    const a=await subscribe(A,topic(0)),b=await subscribe(B,topic(1));
    check('Both room members authorized',a.status==='SUBSCRIBED'&&b.status==='SUBSCRIBED');
    if(!resumed){
    const outsider=await subscribe(C,topic(0));check('Outsider cannot join known member topic',outsider.status!=='SUBSCRIBED');await C.removeChannel(outsider.channel);
    const ownOutsider=await subscribe(C,topic(2));check('Outsider cannot join own derived topic for another room',ownOutsider.status!=='SUBSCRIBED');await C.removeChannel(ownOutsider.channel);
    const parts=tokens[2].split('.');parts[1]=Buffer.from(JSON.stringify({...JSON.parse(Buffer.from(parts[1],'base64url')),sub:ids[0]})).toString('base64url');
    const forged=await newClient(parts.join('.')),forgedChannel=await subscribe(forged,topic(0));check('Forged JWT cannot subscribe',forgedChannel.status!=='SUBSCRIBED');await forged.removeAllChannels();
    const published=await a.channel.send({type:'broadcast',event:'changed',payload:{kind:'match_changed',version:999999}});await delay(300);
    check('Authenticated member cannot publish authoritative hint',published!=='ok'&&!a.messages.some(m=>m.version===999999)&&!b.messages.some(m=>m.version===999999));
    const publicChannel=await subscribe(C,topic(0),false);
    const before=b.messages.length;await lobby(1,'leave',{roomId:room.roomId,revision:1});await delay(500);
    check('Cached departed channel receives no leave signal',b.messages.length===before);
    const departedProbe=await newClient(tokens[1]),departed=await subscribe(departedProbe,topic(1));check('Departed member cannot resubscribe',departed.status!=='SUBSCRIBED');await departedProbe.removeAllChannels();
    const other=(await lobby(2,'create')).room;await lobby(1,'join',{code:other.code});
    const otherProbe=await newClient(tokens[1]),otherChannel=await subscribe(otherProbe,topic(1,other.roomId));check('Guest in other room authorized only there',otherChannel.status==='SUBSCRIBED');
    const deniedOld=await subscribe(otherProbe,topic(1));check('Guest in other room denied original room',deniedOld.status!=='SUBSCRIBED');await otherProbe.removeAllChannels();
    await lobby(2,'cancel',{roomId:other.roomId,revision:1});await lobby(2,'join',{code:room.code});await delay(600);
    check('Departed cached socket gets no future room changes',b.messages.length===before);
    check('Public topic never receives private hints',publicChannel.messages.length===0);
    check('Server payload contains only kind/version and generated message UUID',a.messages.length>0&&a.messages.every(m=>Object.keys(m).sort().join(',')==='id,kind,version'&&/^[0-9a-f-]{36}$/.test(m.id)));
    await lobby(2,'leave',{roomId:room.roomId,revision:3});await lobby(1,'join',{code:room.code});
    }else{
      report.reusedSecurity='.local-qa/r5-02b-quiet-sync/live-1795789718585.json';
      const current=(await lobby(1,'getMine')).room;await lobby(1,'leave',{roomId:room.roomId,revision:current.revision});await lobby(1,'join',{code:room.code});await delay(800);
      report.payloadKeys=a.messages.map(m=>Object.keys(m).sort());
      check('Server payload contains only kind/version and generated message UUID',a.messages.length>0&&a.messages.every(m=>Object.keys(m).sort().join(',')==='id,kind,version'&&/^[0-9a-f-]{36}$/.test(m.id)));
    }
    for(const c of clients)await c.removeAllChannels();
    // Observe real app requests and channel lifecycle, without logging JWTs/frames.
    const observe=`window.qm={reads:0,mutations:0,broadcast:0,joins:0,channels:0,maxChannels:0};window.qmatch=null;
      const realFetch=fetch;window.fetch=async(...args)=>{let u=String(args[0]?.url??args[0]);if(u.includes('/functions/v1/banqi-')){try{let b=JSON.parse(args[1]?.body);if(['getMine','snapshot'].includes(b.op??b.action))qm.reads++;else qm.mutations++;}catch{}}
      const r=await realFetch(...args);if(u.includes('/functions/v1/banqi-match'))r.clone().json().then(b=>{if(b.ok&&b.match)qmatch=b.match;}).catch(()=>{});return r;};
      const Native=WebSocket;window.WebSocket=class extends Native{constructor(...args){super(...args);this.rooms=new Set();this.addEventListener('message',e=>{try{let m=JSON.parse(e.data);if(Array.isArray(m))m={topic:m[2],event:m[3],payload:m[4]};if(m.event==='broadcast'&&m.payload?.event==='changed')qm.broadcast++;}catch{}});this.addEventListener('close',()=>{qm.channels-=this.rooms.size;this.rooms.clear();});}send(data){try{let m=JSON.parse(data);if(Array.isArray(m))m={topic:m[2],event:m[3],payload:m[4]};if(m.topic?.startsWith('realtime:banqi:')){if(m.event==='phx_join'&&!this.rooms.has(m.topic)){this.rooms.add(m.topic);qm.joins++;qm.channels++;qm.maxChannels=Math.max(qm.maxChannels,qm.channels);}if(m.event==='phx_leave'&&this.rooms.delete(m.topic))qm.channels--;}}catch{}return super.send(data);}};`;
    for(const browser of browsers.slice(0,2)){await browser.send('Page.addScriptToEvaluateOnNewDocument',{source:observe});await navigate(browser,'http://127.0.0.1:8080/?onlinePreview=1');}
    await wait(browsers[0],`document.querySelector('#online-start')&&!document.querySelector('#online-start').disabled`);
    await wait(browsers[1],`qm.channels===1`);
    const lobbyIdle=await Promise.all(browsers.slice(0,2).map(x=>x.evaluate('qm.reads')));await delay(4000);
    check('Waiting lobby has no 3-second poll',JSON.stringify(lobbyIdle)===JSON.stringify(await Promise.all(browsers.slice(0,2).map(x=>x.evaluate('qm.reads')))));
    await browsers[0].evaluate(`document.querySelector('#online-start').click()`);
    for(const x of browsers.slice(0,2))await wait(x,`document.querySelector('#board').dataset.owner==='online'&&qmatch?.version===0`);
    await delay(1000);let beforeMetrics=await Promise.all(browsers.slice(0,2).map(x=>x.evaluate('({...qm})')));
    console.log('Idle gate: 65 seconds, no gameplay inputs');await delay(65000);
    const afterMetrics=await Promise.all(browsers.slice(0,2).map(x=>x.evaluate('({...qm})')));
    report.measurements.idle={seconds:65,before:beforeMetrics,after:afterMetrics};
    check('65s idle: zero HTTP reads, one private channel per client',afterMetrics.every((m,i)=>m.reads===beforeMetrics[i].reads&&m.channels===1&&m.maxChannels===1));
    const initial=await browsers[0].evaluate('qmatch'),actor=initial.snapshot.turn,start=Date.now();
    await browsers[actor].evaluate(`document.querySelector('#cell-0').click()`);
    for(const x of browsers.slice(0,2))await wait(x,'qmatch?.version===1');await delay(500);
    let afterAction=await Promise.all(browsers.slice(0,2).map(x=>x.evaluate('({...qm})')));
    report.measurements.action={actor,elapsedMs:Date.now()-start,before:afterMetrics,after:afterAction};
    check('Own ack: no snapshot; opponent commit: exactly one fetch',afterAction[actor].reads===afterMetrics[actor].reads&&afterAction[1-actor].reads===afterMetrics[1-actor].reads+1);
    const peer=browsers[1];await peer.evaluate(`window.dispatchEvent(new Event('offline'))`);await wait(peer,'qm.channels===0');
    await peer.evaluate(`window.dispatchEvent(new Event('online'))`);await wait(peer,`qm.channels===1&&qm.reads===${afterAction[1].reads+1}`);await delay(500);
    const reconnected=await peer.evaluate('({...qm})');report.measurements.reconnect={before:afterAction[1],after:reconnected};
    check('Reconnect: one fresh snapshot and never two channels',reconnected.reads===afterAction[1].reads+1&&reconnected.maxChannels===1);
    check('No JS exceptions',browsers.every(x=>!x.errors.some(e=>e.method==='Runtime.exceptionThrown')));
    report.result='PASS';report.profiles=browsers.map(x=>x.output);report.profilePaths=browsers.map(x=>x.profile);save();console.log(JSON.stringify({result:report.result,checks:report.checks.length,evidence:file,measurements:report.measurements}));
  }catch(e){report.metricsOnFailure=await Promise.all(browsers.map(b=>b.evaluate('window.qm??null').catch(()=>null)));report.failedCheck=e.message.split('\n')[0];report.profiles=browsers.map(x=>x.output);report.profilePaths=browsers.map(x=>x.profile);save();console.log(JSON.stringify({result:'PARTIAL',failedCheck:report.failedCheck,evidence:file}));process.exitCode=1;}
  finally{for(const c of clients)await c.removeAllChannels().catch(()=>{});for(const b of browsers)await b.close();}
})().catch(()=>{console.log('Quiet gate initialization failed');process.exitCode=1;});
