// Narrow R5-03A UI gate. Existing QA identities/room can be resumed; no DB writes.
const fs=require('fs'),assert=require('assert/strict'),{createHash}=require('crypto'),launch=require('../helpers/chrome.cjs');
const pause=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
 assert.ok(process.argv.includes('--live'));const arg=process.argv.find(x=>x.startsWith('--resume=')),prior=arg?JSON.parse(fs.readFileSync(arg.slice(9))):null;
 const published=process.argv.includes('--public'),base=published?'https://vesperkrock.github.io/banqi-game/':'http://127.0.0.1:8080/';
 const old=JSON.parse(fs.readFileSync('.local-qa/r5-02b-quiet-sync/live-1795789912759.json'));
 const report={result:'PARTIAL',public:published,checks:[],sourceHashes:{},profilePaths:[],newUsers:prior?0:1};
 for(const f of ['index.html','js/app.js','js/offline.mjs','js/online-lobby.mjs'])report.sourceHashes[f]=createHash('sha256').update(fs.readFileSync(f)).digest('hex');
 const file='.local-qa/r5-03a/'+(published?'public-':'live-')+Date.now()+'.json',browsers=[],save=()=>fs.writeFileSync(file,JSON.stringify(report,null,2));
 const check=(n,v)=>{assert.ok(v,n);report.checks.push(n);save();};
 const wait=(b,c)=>b.evaluate(`new Promise((r,j)=>{let s=performance.now();const f=()=>(${c})?r():performance.now()-s>14000?j(Error('Wait '+${JSON.stringify(c)})):setTimeout(f,40);f();})`);
 const nav=async(b,url)=>{const p=b.waitForEvent('Page.loadEventFired');await b.send('Page.navigate',{url});await p;};
 const click=(b,s)=>b.evaluate(`document.querySelector(${JSON.stringify(s)}).click()`);
 const online=b=>b.evaluate(`document.querySelector('#game-mode').value='online';document.querySelector('#game-mode').dispatchEvent(new Event('change'))`);
 const observe=fs.readFileSync('tests/match/quiet-live.cjs','utf8').match(/const observe=`([\s\S]*?)`;/)[1];
 const foreground=b=>b.evaluate(`Object.defineProperty(document,'visibilityState',{configurable:true,value:'hidden'});document.dispatchEvent(new Event('visibilitychange'));Object.defineProperty(document,'visibilityState',{configurable:true,value:'visible'});document.dispatchEvent(new Event('visibilitychange'));`);
 try{
  for(let i=0;i<2;i++){
   const b=await launch({suite:'r5-03a-live-'+i,port:i===0?8080:0,profilePath:prior?.profilePaths[i]??(i===0?old.profilePaths[2]:undefined)});browsers.push(b);report.profilePaths.push(b.profile);save();
   await b.send('Page.addScriptToEvaluateOnNewDocument',{source:observe});
   if(published){await nav(b,'http://127.0.0.1:8080/');await b.evaluate(`import('./js/online-auth.mjs').then(m=>m.onlineAuth.ensureIdentity()).then(()=>true)`);const session=await b.evaluate(`localStorage.getItem('banqi-online-auth-v1')`);
    const x=await b.send('Page.addScriptToEvaluateOnNewDocument',{source:`if(location.origin==='https://vesperkrock.github.io')localStorage.setItem('banqi-online-auth-v1',${JSON.stringify(session)});`});await nav(b,base);await b.send('Page.removeScriptToEvaluateOnNewDocument',{identifier:x.identifier});
   }else await nav(b,base);
   await wait(b,`document.querySelectorAll('#board .cell').length===32`);
   check('Three options; normal URL no Online requests '+i,await b.evaluate(`[...document.querySelector('#game-mode').options].map(x=>x.value).join(',')==='local,solo,online'&&!document.querySelector('#online-lobby')&&!performance.getEntriesByType('resource').some(r=>/online-|supabase|esm.sh/.test(r.name))`));
   await online(b);await wait(b,`document.querySelector('#board').dataset.owner==='online'||document.querySelector('#online-create')&&!document.querySelector('#online-create').disabled`);
  }
  const [A,B]=browsers,ids=await Promise.all(browsers.map(b=>b.evaluate(`import('./js/online-auth.mjs').then(m=>m.onlineAuth.ensureIdentity()).then(u=>u.id)`)));
  check('Two independent Anonymous identities',new Set(ids).size===2);
  if(await A.evaluate(`document.querySelector('#board').dataset.owner!=='online'`)){
   if(await A.evaluate(`document.querySelector('#online-room').hidden`))await click(A,'#online-create');await wait(A,`!document.querySelector('#online-room').hidden`);
   const room=await A.evaluate(`import('./js/online-auth.mjs').then(m=>m.onlineAuth.roomAction({action:'getMine'})).then(r=>r.room)`);report.roomId=room.roomId;save();
   check('Six-digit unexpired invitation',/^[0-9]{6}$/.test(room.code)&&Date.parse(room.expiresAt)>Date.now());
   const self=await A.evaluate(`import('./js/online-auth.mjs').then(m=>m.onlineAuth.roomAction({action:'join',code:${JSON.stringify(room.code)},requestId:crypto.randomUUID()}))`);
   check('Host self-join never takes guest seat',self.room.role==='host'&&self.room.seats[1]===false);
   await click(A,'#online-close');await wait(A,`document.querySelector('#game-mode').value==='local'`);await online(A);await wait(A,`!document.querySelector('#online-create').disabled`);
   check('Close/reopen retains waiting room',await A.evaluate(`document.querySelector('#online-code').textContent===${JSON.stringify(room.code)}`));
   await foreground(B);await wait(B,`!document.querySelector('#online-join').disabled`);check('Roomless guest foreground ready',true);
   await nav(B,base);await online(B);await wait(B,`document.querySelector('#online-join')&&!document.querySelector('#online-join').disabled`);await foreground(B);await wait(B,`!document.querySelector('#online-join').disabled`);
   await B.evaluate(`window.dispatchEvent(new Event('offline'));window.dispatchEvent(new Event('online'))`);await wait(B,`!document.querySelector('#online-join').disabled`);
   check('Roomless guest reload/foreground/reconnect ready',true);
   await B.evaluate(`document.querySelector('#online-code-input').value=${JSON.stringify(room.code)};document.querySelector('#online-join-form').requestSubmit();document.querySelector('#online-join-form').requestSubmit();`);
   await wait(A,`!document.querySelector('#online-start').disabled`);await wait(B,`!document.querySelector('#online-room').hidden`);
   check('Both seats filled; guest cannot Start',await B.evaluate(`document.querySelector('#online-start').hidden&&document.querySelector('#online-seat-2').textContent.includes('(Bạn)')`));
   const C=await launch({suite:'r5-03a-third',profilePath:old.profilePaths[0]});try{await nav(C,'http://127.0.0.1:8080/');const denied=await C.evaluate(`import('./js/online-auth.mjs').then(async m=>{await m.onlineAuth.ensureIdentity();try{await m.onlineAuth.roomAction({action:'join',code:${JSON.stringify(room.code)},requestId:crypto.randomUUID()});return 'allowed';}catch(e){return e.code;}})`);check('Third existing identity denied occupied room',denied==='ROOM_FULL');}finally{await C.close();}
   await click(A,'#online-start');
  }else report.roomId=(await A.evaluate('qmatch')).roomId;
  for(const b of browsers)await wait(b,`qmatch&&document.querySelector('#board').dataset.owner==='online'&&qm.channels===1`);
  await pause(1000);let pair=await Promise.all(browsers.map(b=>b.evaluate('qmatch')));assert.deepEqual(pair[0].snapshot,pair[1].snapshot);check('Same board and correct Online label',await A.evaluate(`document.querySelector('#game-mode').value==='online'&&!document.querySelector('#game-mode').disabled`));
  for(let step=0;step<(process.argv.includes('--observe-only')?0:2);step++){
   const m=pair[0],b=browsers[m.snapshot.turn],index=m.snapshot.board.findIndex(p=>p?.faceDown);assert.ok(index>=0);
   await wait(b,`document.querySelector('#cell-${index}').getAttribute('aria-disabled')==='false'&&!document.querySelector('#board').dataset.animating`);await click(b,'#cell-'+index);
   for(const x of browsers)await wait(x,`qmatch?.version===${m.version+1}`);pair=await Promise.all(browsers.map(x=>x.evaluate('qmatch')));assert.deepEqual(pair[0].snapshot,pair[1].snapshot);
  }if(!process.argv.includes('--observe-only'))check('Both players flip a legal turn via UI',true);else report.reusedGameplay='.local-qa/r5-03a/live-1796069303102.json';report.version=pair[0].version;
  const before=await Promise.all(browsers.map(b=>b.evaluate('({...qm})')));const idleMs=process.argv.includes('--errors-only')?500:8000;await pause(idleMs);const after=await Promise.all(browsers.map(b=>b.evaluate('({...qm})')));report.idle={seconds:idleMs/1000,before,after};
  check('Idle no HTTP reads, max one private channel',after.every((x,i)=>x.reads===before[i].reads&&x.channels===1&&x.maxChannels===1));
  for(const [w,h]of [[390,844],[800,360],[844,390]]){await B.send('Emulation.setTouchEmulationEnabled',{enabled:true});await B.send('Emulation.setDeviceMetricsOverride',{width:w,height:h,deviceScaleFactor:1,mobile:true});await pause(150);check('Online viewport '+w+'x'+h,await B.evaluate(`document.documentElement.scrollHeight<=innerHeight+1&&document.documentElement.scrollWidth<=innerWidth+1&&document.querySelectorAll('.cell').length===32&&[...document.querySelectorAll('.cell')].every(c=>{let r=c.getBoundingClientRect();return r.top>=0&&r.left>=0&&r.bottom<=innerHeight+1&&r.right<=innerWidth+1})`));}
  await B.evaluate(`window.confirm=()=>true;document.querySelector('#game-mode').value='local';document.querySelector('#game-mode').dispatchEvent(new Event('change'))`);await wait(B,'qm.channels===0');const n=await B.evaluate('qm.reads');await pause(3500);
  check('Return Offline removes channel and stops Online reads',await B.evaluate(`!document.querySelector('#board').dataset.owner&&qm.reads===${n}&&document.querySelector('#game-mode').value==='local'`));
  report.browserErrors=browsers.map(b=>b.errors.map(e=>({method:e.method,text:e.params?.errorText??e.params?.entry?.text??e.params?.exceptionDetails?.text??e.params?.args?.map(a=>a.value).join(' '),cancelled:e.params?.canceled===true,url:e.params?.entry?.url?.split('?')[0]})));save();
  check('No JS/console/404 errors',report.browserErrors.every(list=>list.every(e=>e.method==='Network.loadingFailed'&&e.cancelled&&e.text==='net::ERR_ABORTED')));report.result='PASS';report.browserEvidence=browsers.map(b=>b.output);save();console.log(JSON.stringify({result:report.result,checks:report.checks.length,evidence:file}));
 }catch(e){report.failedCheck=e.message.split('\n')[0];save();console.log(JSON.stringify({result:'PARTIAL',failedCheck:report.failedCheck,evidence:file}));process.exitCode=1;}
 finally{for(const b of browsers)await b.close();}
})().catch(e=>{console.log(e.message);process.exitCode=1;});
