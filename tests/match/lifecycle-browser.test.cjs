const test=require('node:test'),assert=require('assert/strict'),launch=require('../helpers/chrome.cjs');
test('Lifecycle UI and stable foreground board',{timeout:40000},async t=>{
 const {createServerGame,publicSnapshot}=await import('../../supabase/functions/banqi-match/engine-adapter.mjs');
 const roomId='11111111-1111-4111-8111-111111111111',state=createServerGame();
 const match={roomId,player:0,version:0,snapshot:publicSnapshot(state),event:null};
 const finished={...match,version:1,snapshot:publicSnapshot({...state,status:'finished',result:{outcome:'win',winner:1,reason:'resignation'}})};
 const b=await launch({suite:'r5-03b-browser'});t.after(()=>b.close());const e=b.evaluate;
 const wait=c=>e(`new Promise((r,j)=>{let n=0;const f=()=>(${c})?r():++n>350?j(Error('wait '+${JSON.stringify(c)})):setTimeout(f,20);f();})`);
 const choose=value=>e(`document.querySelector('#game-mode').value='${value}';document.querySelector('#game-mode').dispatchEvent(new Event('change'))`);
 await b.navigate();await b.send('Fetch.enable',{patterns:[{urlPattern:'*js/online-auth.mjs',requestStage:'Request'}]});const paused=b.waitForEvent('Fetch.requestPaused');await choose('online');const request=await paused;
 const mock=`window.qaMatch=${JSON.stringify(match)};window.qaRoom=null;window.qaCalls=[];window.qaHold=false;window.qaRooms=[];window.qaSignal=null;
 export const onlineAuth={ensureIdentity:async()=>({id:'22222222-2222-4222-8222-222222222222'}),
 watchRoom:async(id,c)=>{qaSignal=c;queueMicrotask(()=>c.onStatus('SUBSCRIBED'));return async()=>{};},
 roomAction:async b=>{qaRooms.push(b);if(b.action==='create')qaRoom={roomId:'33333333-3333-4333-8333-333333333333',code:'003456',role:'host',seats:[true,false],lobbyStatus:'waiting',revision:0,expiresAt:new Date(Date.now()+1200000).toISOString()};return {ok:true,room:qaRoom};},
 matchAction:async b=>{qaCalls.push(structuredClone(b));if(b.op==='resign')qaMatch=${JSON.stringify(finished)};if(b.op==='dismiss')qaMatch=null;if(b.op==='start')qaMatch={...${JSON.stringify(match)},roomId:b.roomId};
 if(qaHold&&['getMine','snapshot'].includes(b.op))return new Promise(r=>{window.qaRelease=()=>r({ok:true,match:qaMatch});});return {ok:true,match:qaMatch};}};`;
 await b.send('Fetch.fulfillRequest',{requestId:request.requestId,responseCode:200,responseHeaders:[{name:'Content-Type',value:'text/javascript'}],body:Buffer.from(mock).toString('base64')});await b.send('Fetch.disable');
 await wait(`document.querySelector('#board').dataset.owner==='online'&&!document.querySelector('#online-resign').disabled`);await e('new Promise(r=>setTimeout(r,250))');
 await t.test('Foreground locks input, keeps image nodes and turn text, coalesces refresh',async()=>{
  await e(`window.qaImages=[...document.querySelectorAll('#board img')];window.qaTurn=document.querySelector('#game-status').textContent;window.qaMutations=0;window.qaObserver=new MutationObserver(ms=>{qaMutations+=ms.filter(m=>m.type==='childList'||m.attributeName==='src').length;});qaObserver.observe(document.querySelector('#board'),{subtree:true,childList:true,attributes:true,attributeFilter:['src']});window.qaBefore=qaCalls.length;qaHold=true;
  Object.defineProperty(document,'visibilityState',{configurable:true,value:'hidden'});document.dispatchEvent(new Event('visibilitychange'));Object.defineProperty(document,'visibilityState',{configurable:true,value:'visible'});document.dispatchEvent(new Event('visibilitychange'));`);
  await wait(`typeof qaRelease==='function'`);await e(`document.dispatchEvent(new Event('visibilitychange'));window.dispatchEvent(new Event('pageshow'));qaSignal.onStatus('SUBSCRIBED');`);
  assert.equal(await e(`qaCalls.length-qaBefore`),1);assert.equal(await e(`[...document.querySelectorAll('.cell')].every(c=>c.getAttribute('aria-disabled')==='true')`),true);
  assert.equal(await e(`qaMutations===0&&qaImages.every((x,i)=>x===document.querySelectorAll('#board img')[i])&&document.querySelector('#game-status').textContent===qaTurn&&!document.querySelector('#bot-status').textContent.includes('Đang đồng bộ')`),true);
  await e('qaHold=false;qaRelease()');await wait(`!document.querySelector('#online-resign').disabled`);assert.equal(await e('qaCalls.length-qaBefore'),1);assert.equal(await e('qaMutations'),0);await e('qaObserver.disconnect()');
 });
 await t.test('Return Offline is view-only, reject/accept resign is explicit and single submit',async()=>{
  await e('window.confirm=()=>true');await choose('local');await wait(`!document.querySelector('#board').dataset.owner`);assert.equal(await e(`qaCalls.filter(c=>c.op==='resign').length`),0);
  await choose('online');await wait(`!document.querySelector('#online-resign').disabled`);
  await e(`window.confirm=()=>false;document.querySelector('#online-resign').click()`);assert.equal(await e(`qaCalls.filter(c=>c.op==='resign').length`),0);
  await e(`window.confirm=()=>true;document.querySelector('#online-resign').click();document.querySelector('#online-resign').click()`);
  await wait(`document.querySelector('#result-dialog').open`);assert.equal(await e(`qaCalls.filter(c=>c.op==='resign').length`),1);
  assert.match(await e(`document.querySelector('#result-message').textContent`),/đối phương.*thắng.*chịu thua/);
  assert.equal(await e(`[...document.querySelectorAll('#board .cell')].every(c=>!c.innerHTML.includes('/red/')&&!c.innerHTML.includes('/black/'))`),true);
 });
 await t.test('Finished dismissal leads to fresh lobby, never auto-creates a room or reopens old result',async()=>{
  await wait(`!document.querySelector('#online-next-room').disabled`);await e(`document.querySelector('#online-next-room').click()`);await wait(`document.querySelector('#online-lobby').open&&!document.querySelector('#online-create').disabled`);
  assert.equal(await e(`document.querySelector('#result-dialog').open`),false);assert.equal(await e(`qaRooms.filter(c=>c.action==='create').length`),0);
  await e(`document.querySelector('#online-create').click()`);await wait(`document.querySelector('#online-code').textContent==='003456'`);
  assert.equal(await e(`qaCalls.filter(c=>c.op==='dismiss').length`),1);assert.equal(await e(`document.querySelector('#game-mode').value`),'online');
 });
 await t.test('New lobby starts and owns the new board without reload',async()=>{
  assert.equal(await e(`document.querySelector('#online-start').hidden`),true);
  await e(`document.querySelector('#online-start').click()`);assert.equal(await e(`qaCalls.filter(c=>c.op==='start').length`),0);
  await e(`qaRoom.seats=[true,true];qaRoom.lobbyStatus='full';qaRoom.revision=1;qaSignal.onSignal({kind:'room_changed',version:1})`);
  await wait(`!document.querySelector('#online-start').hidden&&!document.querySelector('#online-start').disabled`);await e(`document.querySelector('#online-start').click()`);
  try { await wait(`document.querySelector('#board').dataset.owner==='online'&&!document.querySelector('#online-resign').disabled`); }
  catch { assert.fail(JSON.stringify(await e(`({owner:document.querySelector('#board').dataset.owner,matchStatus:document.querySelector('#online-match-status').textContent,lobby:document.querySelector('#online-lobby').open,mode:document.querySelector('#game-mode').value,calls:qaCalls,resign:document.querySelector('#online-resign').outerHTML})`))); }
  assert.equal(await e(`document.querySelector('#result-dialog').open`),false);assert.equal(await e(`qaCalls.filter(c=>c.op==='start').length`),1);
 });
 assert.deepEqual(b.errors,[]);
});
