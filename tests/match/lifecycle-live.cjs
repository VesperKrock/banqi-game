// Focused lifecycle gate using the existing R5-03A profiles. Tokens stay in RAM.
const fs=require('fs'),assert=require('assert/strict'),{randomUUID,createHash}=require('crypto'),launch=require('../helpers/chrome.cjs');
const pause=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
 assert.ok(process.argv.includes('--live'));const prior=JSON.parse(fs.readFileSync('.local-qa/r5-03a/live-1796069181546.json'));
 const arg=process.argv.find(x=>x.startsWith('--resume=')),resume=arg?JSON.parse(fs.readFileSync(arg.slice(9))):null;
 const report={result:'PARTIAL',checks:resume?.checks??[],profilePaths:prior.profilePaths,newUsers:0,newRoom:resume?.newRoom??null,oldRoom:resume?.oldRoom,sourceHashes:{}};
 const file='.local-qa/r5-03b/live-'+Date.now()+'.json',browsers=[];const save=()=>fs.writeFileSync(file,JSON.stringify(report,null,2));
 for(const f of ['js/online-match.mjs','js/online-lobby.mjs','js/offline.mjs','supabase/functions/banqi-match/service.mjs','supabase/functions/banqi-match/contract.mjs','supabase/migrations/20261201000100_match_lifecycle.sql'])report.sourceHashes[f]=createHash('sha256').update(fs.readFileSync(f)).digest('hex');
 const check=(n,v)=>{assert.ok(v,n);if(!report.checks.includes(n))report.checks.push(n);save();};
 const wait=(b,c)=>b.evaluate(`new Promise((r,j)=>{let s=performance.now();const f=()=>(${c})?r():performance.now()-s>8500?j(Error('Wait '+${JSON.stringify(c)})):setTimeout(f,40);f();})`);
 const nav=async(b,url='http://127.0.0.1:8080/')=>{const p=b.waitForEvent('Page.loadEventFired');await b.send('Page.navigate',{url});await p;};
 const click=(b,s)=>b.evaluate(`document.querySelector(${JSON.stringify(s)}).click()`),online=b=>b.evaluate(`document.querySelector('#game-mode').value='online';document.querySelector('#game-mode').dispatchEvent(new Event('change'))`);
 const {SUPABASE_URL:url,SUPABASE_PUBLISHABLE_KEY:key}=await import('../../js/online-config.mjs');let tokens=[];
 const api=async(i,body,path='/functions/v1/banqi-match')=>{const r=await fetch(url+path,{method:'POST',headers:{apikey:key,Authorization:'Bearer '+tokens[i],'Content-Type':'application/json'},body:JSON.stringify(body)});return {status:r.status,body:await r.json()};};
 const observe=fs.readFileSync('tests/match/quiet-live.cjs','utf8').match(/const observe=`([\s\S]*?)`;/)[1];
 try{
  for(let i=0;i<2;i++){const b=await launch({suite:'r5-03b-live-'+i,port:i===0?8080:0,profilePath:prior.profilePaths[i]});browsers.push(b);await b.send('Page.addScriptToEvaluateOnNewDocument',{source:observe});await nav(b);await online(b);await wait(b,`qmatch||document.querySelector('#online-create')&&!document.querySelector('#online-create').disabled`);tokens.push(await b.evaluate(`JSON.parse(localStorage.getItem('banqi-online-auth-v1')).access_token`));}
  const [A,B]=browsers;let current=(await api(0,{op:'getMine'})).body.match;
  if(!report.checks.includes('Terminal race commits one result and exact replay')){
   assert.equal(current.snapshot.status,'playing');
   for(const b of browsers)await wait(b,`!document.querySelector('#online-resign').disabled&&document.querySelector('#board').dataset.owner==='online'`);
   await pause(300);
   // Real foreground path: hold only the response delivery, never modify its data.
   await A.evaluate(`window.qaImages=[...document.querySelectorAll('#board img')];window.qaTurn=document.querySelector('#game-status').textContent;window.qaBefore=qm.reads;window.qaHold=true;const real=fetch;window.fetch=async(...a)=>{const r=await real(...a);let body;try{body=JSON.parse(a[1]?.body);}catch{}if(qaHold&&body?.op==='snapshot')await new Promise(done=>{window.qaRelease=done;});return r;};Object.defineProperty(document,'visibilityState',{configurable:true,value:'hidden'});document.dispatchEvent(new Event('visibilitychange'));Object.defineProperty(document,'visibilityState',{configurable:true,value:'visible'});document.dispatchEvent(new Event('visibilitychange'));`);
   await wait(A,`typeof qaRelease==='function'`);await A.evaluate(`document.dispatchEvent(new Event('visibilitychange'));window.dispatchEvent(new Event('pageshow'))`);
   report.foreground=await A.evaluate(`({reads:qm.reads-qaBefore,imagesStable:qaImages.every((x,i)=>x===document.querySelectorAll('#board img')[i]),turnStable:document.querySelector('#game-status').textContent===qaTurn,locked:[...document.querySelectorAll('.cell')].every(c=>c.getAttribute('aria-disabled')==='true')})`);save();
   check('Foreground one read, locked input, stable images and turn text',report.foreground.reads===1&&report.foreground.imagesStable&&report.foreground.turnStable&&report.foreground.locked);
   await A.evaluate('qaHold=false;qaRelease()');await wait(A,`!document.querySelector('#online-resign').disabled`);
   check('Foreground no redundant trailing snapshot',await A.evaluate('qm.reads===qaBefore+1'));
   const forbidden={op:'resign',roomId:current.roomId,requestId:randomUUID(),baseVersion:current.version,winner:0};check('Client-supplied result rejected',(await api(0,forbidden)).status===400);
   const C=await launch({suite:'r5-03b-outsider',profilePath:JSON.parse(fs.readFileSync('.local-qa/r5-02b-quiet-sync/live-1795789912759.json')).profilePaths[0]});
   try{await nav(C);await C.evaluate(`import('./js/online-auth.mjs').then(m=>m.onlineAuth.ensureIdentity()).then(()=>true)`);tokens[2]=await C.evaluate(`JSON.parse(localStorage.getItem('banqi-online-auth-v1')).access_token`);
    check('Outsider cannot resign',(await api(2,{op:'resign',roomId:current.roomId,requestId:randomUUID(),baseVersion:current.version})).body.error==='NOT_FOUND');
   }finally{await C.close();}
   check('Authenticated cannot call service lifecycle RPC directly',(await api(0,{p_uid:randomUUID(),p_command:{op:'resign'}},'/rest/v1/rpc/banqi_match_lifecycle')).status>=400);
   const cmds=[0,1].map(()=>({op:'resign',roomId:current.roomId,requestId:randomUUID(),baseVersion:current.version}));const raced=await Promise.all(cmds.map((cmd,i)=>api(i,cmd)));assert.equal(raced.filter(r=>r.body.ok).length,1);
   const winner=raced.findIndex(r=>r.body.ok);assert.equal(raced[1-winner].body.error,'GAME_OVER');assert.deepEqual((await api(winner,cmds[winner])).body,raced[winner].body);
   check('Terminal race commits one result and exact replay',true);report.oldRoom=current.roomId;save();
  }
  if(!report.newRoom){
  for(const b of browsers){await wait(b,`qmatch?.snapshot.status==='finished'&&document.querySelector('#result-dialog').open&&!document.querySelector('#online-next-room').disabled`);}
  let pair=await Promise.all(browsers.map(b=>b.evaluate('qmatch')));assert.deepEqual(pair[0].snapshot,pair[1].snapshot);check('Both players receive terminal state before unsubscribing',await A.evaluate('qm.channels===0')&&await B.evaluate('qm.channels===0'));
  for(const b of browsers){await click(b,'#online-next-room');await wait(b,`document.querySelector('#online-lobby').open&&!document.querySelector('#online-create').disabled`);}
  check('Dismissal persists across reload',(await api(0,{op:'getMine'})).body.match===null&&(await api(1,{op:'getMine'})).body.match===null);
  if(!report.newRoom){await click(A,'#online-create');await wait(A,`!document.querySelector('#online-room').hidden`);const r=(await api(0,{action:'getMine'},'/functions/v1/banqi-rooms')).body.room;report.newRoom=r;save();}
  }
  const r=report.newRoom;if(!current||current.roomId!==r.roomId){await B.evaluate(`document.querySelector('#online-code-input').value=${JSON.stringify(r.code)};document.querySelector('#online-join-form').requestSubmit()`);await wait(A,`!document.querySelector('#online-start').hidden&&!document.querySelector('#online-start').disabled`);await click(A,'#online-start');}
  for(const b of browsers)await wait(b,`qmatch?.roomId===${JSON.stringify(r.roomId)}&&qmatch.version===0&&!document.querySelector('#online-resign').disabled`);
  check('Released memberships create/join/start a different room',r.roomId!==report.oldRoom);
  current=(await api(0,{op:'snapshot',roomId:r.roomId})).body.match;
  const wrong=1-current.snapshot.turn;check('Wrong-turn move remains rejected',(await api(wrong,{op:'act',roomId:r.roomId,requestId:randomUUID(),baseVersion:0,action:{type:'flip',at:'a1'}})).body.error==='NOT_YOUR_TURN');
  await click(browsers[current.snapshot.turn],'#cell-0');for(const b of browsers)await wait(b,'qmatch?.version===1');check('Normal move still commits and synchronizes',true);
  await pause(600);const reads=await Promise.all(browsers.map(b=>b.evaluate('qm.reads')));await pause(4000);check('No idle HTTP polling',JSON.stringify(reads)===JSON.stringify(await Promise.all(browsers.map(b=>b.evaluate('qm.reads')))));
  // Return Offline is never resignation; reopen the same active game.
  await B.evaluate(`window.confirm=()=>true;document.querySelector('#game-mode').value='local';document.querySelector('#game-mode').dispatchEvent(new Event('change'))`);check('Returning Offline does not finish game',(await api(0,{op:'snapshot',roomId:r.roomId})).body.match.snapshot.status==='playing');await online(B);await wait(B,`!document.querySelector('#online-resign').disabled`);
  // Drop only the ACK after the real server committed, then reload exact pending UUID.
  await B.evaluate(`window.qaDrop=true;const original=fetch;window.fetch=async(...args)=>{let cmd;try{cmd=JSON.parse(args[1]?.body);}catch{}const res=await original(...args);if(qaDrop&&cmd?.op==='resign'&&res.ok){window.qaCommand=cmd;window.qaCommitted=await res.clone().json();qaDrop=false;window.dispatchEvent(new Event('offline'));throw new TypeError('QA simulated lost ACK');}return res;};window.confirm=()=>true;document.querySelector('#online-resign').click();`);
  await wait(B,'window.qaCommitted?.ok');const command=await B.evaluate('qaCommand'),committed=await B.evaluate('qaCommitted');report.lostAck={requestId:command.requestId,roomId:r.roomId,version:committed.match.version};save();
  await nav(B);await online(B);await wait(B,`qmatch?.snapshot.status==='finished'&&!document.querySelector('#online-next-room').disabled`);await wait(A,`qmatch?.snapshot.status==='finished'`);
  assert.deepEqual((await api(1,command)).body,committed);check('Lost ACK/reload retries exact receipt without second result',true);
  const pair=await Promise.all(browsers.map(b=>b.evaluate('qmatch')));assert.deepEqual(pair[0].snapshot,pair[1].snapshot);check('Both seats see same winner and hidden pieces remain redacted',pair[0].snapshot.result.winner===0&&pair.every(m=>m.snapshot.board.filter(p=>p?.faceDown).every(p=>Object.keys(p).sort().join(',')==='faceDown,occupied')));
  for(const b of browsers){await wait(b,`!document.querySelector('#online-next-room').disabled`);await click(b,'#online-next-room');await wait(b,`document.querySelector('#online-lobby').open&&!document.querySelector('#online-create').disabled`);}
  check('Final lobby ready without auto-creating or reviving finished games',(await api(0,{op:'getMine'})).body.match===null&&(await api(1,{op:'getMine'})).body.match===null);
  report.browserErrors=browsers.map(b=>b.errors.map(e=>({method:e.method,text:e.params?.errorText??e.params?.entry?.text??e.params?.exceptionDetails?.text??e.params?.args?.map(a=>a.value).join(' '),cancelled:e.params?.canceled===true})));
  check('No application JS/console/404 errors',report.browserErrors.every(es=>es.every(e=>e.method==='Network.loadingFailed'&&e.cancelled&&e.text==='net::ERR_ABORTED')));
  report.result='PASS';save();console.log(JSON.stringify({result:'PASS',checks:report.checks.length,evidence:file}));
 }catch(e){report.failedCheck=e.message.split('\n')[0];report.diagnostics=await Promise.all(browsers.map(b=>b.evaluate(`({version:window.qmatch?.version,roomId:window.qmatch?.roomId,status:document.querySelector('#online-status')?.textContent,matchStatus:document.querySelector('#online-match-status')?.textContent,board:document.querySelector('#board')?.dataset.owner,resignDisabled:document.querySelector('#online-resign')?.disabled,metrics:window.qm})`).catch(()=>null)));report.browserEvidence=browsers.map(b=>b.output);save();console.log(JSON.stringify({result:'PARTIAL',failedCheck:report.failedCheck,evidence:file}));process.exitCode=1;}
 finally{for(const b of browsers)await b.close();}
})().catch(e=>{console.log(e.message);process.exitCode=1;});
