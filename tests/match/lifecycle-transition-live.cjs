// Resume the accepted QA resignation receipt, then exercise one new room without reload.
const fs=require('fs'),assert=require('assert/strict'),{createHash}=require('crypto'),launch=require('../helpers/chrome.cjs');
const pause=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
 assert.ok(process.argv.includes('--live'));const prior=JSON.parse(fs.readFileSync('.local-qa/r5-03b/live-1796104934402.json'));
 const profiles=[prior.profilePaths[1],prior.profilePaths[0]],browsers=[],report={result:'PARTIAL',checks:[],newUsers:0,profilePaths:profiles,sourceHashes:{}};
 const file='.local-qa/r5-03b/transition-'+Date.now()+'.json',save=()=>fs.writeFileSync(file,JSON.stringify(report,null,2)),check=(n,v)=>{assert.ok(v,n);report.checks.push(n);save();};
 for(const f of ['js/offline.mjs','js/online-match.mjs','js/online-lobby.mjs'])report.sourceHashes[f]=createHash('sha256').update(fs.readFileSync(f)).digest('hex');
 const observe=fs.readFileSync('tests/match/quiet-live.cjs','utf8').match(/const observe=`([\s\S]*?)`;/)[1];
 const wait=(b,c)=>b.evaluate(`new Promise((r,j)=>{let s=performance.now();const f=()=>(${c})?r():performance.now()-s>8500?j(Error('Wait '+${JSON.stringify(c)})):setTimeout(f,40);f();})`);
 const click=(b,s)=>b.evaluate(`document.querySelector(${JSON.stringify(s)}).click()`),online=b=>b.evaluate(`document.querySelector('#game-mode').value='online';document.querySelector('#game-mode').dispatchEvent(new Event('change'))`);
 try{
  for(let i=0;i<2;i++){
   const b=await launch({suite:'r5-03b-transition-'+i,port:i===0?8080:0,profilePath:profiles[i]});browsers.push(b);await b.send('Page.addScriptToEvaluateOnNewDocument',{source:observe});const p=b.waitForEvent('Page.loadEventFired');await b.send('Page.navigate',{url:'http://127.0.0.1:8080/'});await p;
   check('Existing identity '+i,await b.evaluate(`!!localStorage.getItem('banqi-online-auth-v1')`));
   if(i===0){
    const command={op:'resign',roomId:prior.lostAck.roomId,requestId:prior.lostAck.requestId,baseVersion:prior.lostAck.version-1};
    // Replay only the exact accepted receipt owned by this QA identity. No state fixture.
    await b.evaluate(`import('./js/online-auth.mjs').then(async m=>{const u=await m.onlineAuth.ensureIdentity();if(localStorage.getItem('banqi-match-pending-v1'))throw Error('Existing pending command');localStorage.setItem('banqi-match-pending-v1',JSON.stringify({uid:u.id,body:${JSON.stringify(command)}}));})`);
   }
   await online(b);
  }
  const [A,B]=browsers;await wait(A,`document.querySelector('#result-dialog').open&&!document.querySelector('#online-next-room').disabled`);await wait(B,`document.querySelector('#online-create')&&!document.querySelector('#online-create').disabled`);
  check('Original receipt restores authoritative finished result',await A.evaluate(`qmatch.roomId===${JSON.stringify(prior.lostAck.roomId)}&&qmatch.version===${prior.lostAck.version}&&qmatch.snapshot.status==='finished'`));
  await click(A,'#result-close');await click(A,'#result-toggle');await click(A,'#online-next-room');await wait(A,`document.querySelector('#online-lobby').open&&!document.querySelector('#online-create').disabled`);
  await click(A,'#online-create');await wait(A,`!document.querySelector('#online-room').hidden`);const code=await A.evaluate(`document.querySelector('#online-code').textContent`);check('Fresh code and Start hidden while waiting',code!==prior.newRoom.code&&await A.evaluate(`document.querySelector('#online-start').hidden`));
  await B.evaluate(`document.querySelector('#online-code-input').value=${JSON.stringify(code)};document.querySelector('#online-join-form').requestSubmit()`);
  await wait(A,`!document.querySelector('#online-start').hidden&&!document.querySelector('#online-start').disabled`);await wait(B,`!document.querySelector('#online-room').hidden`);await click(A,'#online-start');
  for(const b of browsers)await wait(b,`qmatch?.snapshot.status==='playing'&&qmatch.version===0&&document.querySelector('#board').dataset.owner==='online'&&!document.querySelector('#online-resign').disabled`);
  const pair=await Promise.all(browsers.map(b=>b.evaluate('qmatch')));assert.deepEqual(pair[0].snapshot,pair[1].snapshot);report.roomId=pair[0].roomId;save();
  check('Result to lobby to new Start works in both profiles without reload',pair[0].roomId!==prior.lostAck.roomId&&pair[0].player===0&&pair[1].player===1);
  await pause(300);const before=await Promise.all(browsers.map(b=>b.evaluate('qm.reads')));await pause(3500);check('No idle HTTP reads after transition',JSON.stringify(before)===JSON.stringify(await Promise.all(browsers.map(b=>b.evaluate('qm.reads')))));
  await click(browsers[pair[0].snapshot.turn],'#cell-0');for(const b of browsers)await wait(b,'qmatch?.version===1');check('New game accepts and synchronizes a legal move',true);
  // Finish the only newly-created QA room; no active/waiting fixture is abandoned.
  await A.evaluate(`window.confirm=()=>true;document.querySelector('#online-resign').click()`);for(const b of browsers)await wait(b,`qmatch?.snapshot.status==='finished'&&!document.querySelector('#online-next-room').disabled`);
  for(const b of browsers){await click(b,'#online-next-room');await wait(b,`document.querySelector('#online-lobby').open&&!document.querySelector('#online-create').disabled`);}
  check('Both return to ready lobby; no automatic next room',true);
  report.browserErrors=browsers.map(b=>b.errors.map(e=>({method:e.method,text:e.params?.errorText??e.params?.entry?.text??e.params?.exceptionDetails?.text??e.params?.args?.map(a=>a.value).join(' '),cancelled:e.params?.canceled===true})));
  check('No application errors',report.browserErrors.every(es=>es.every(e=>e.method==='Network.loadingFailed'&&e.cancelled&&e.text==='net::ERR_ABORTED')));
  report.result='PASS';save();console.log(JSON.stringify({result:'PASS',checks:report.checks.length,evidence:file}));
 }catch(e){report.failedCheck=e.message.split('\n')[0];save();console.log(JSON.stringify({result:'PARTIAL',failedCheck:report.failedCheck,evidence:file}));process.exitCode=1;}
 finally{for(const b of browsers)await b.close();}
})().catch(e=>{console.log(e.message);process.exitCode=1;});
