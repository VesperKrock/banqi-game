const test=require('node:test'),assert=require('node:assert/strict');
const tick=()=>new Promise(r=>setImmediate(r));
test('Private Auth channel strips generated metadata and rejects unexpected fields',async()=>{
  const {createOnlineAuth}=await import('../../js/online-auth.mjs');let receive,removed=0,clients=0;const got=[],controller=new AbortController();
  const channel={on(type,filter,cb){receive=cb;return this;},subscribe(){}};
  const auth=createOnlineAuth({loadSdk:async()=>({createClient:()=>{clients++;return {
    auth:{getSession:async()=>({data:{session:{access_token:'qa-only'}}}),getUser:async()=>({data:{user:{id:'11111111-1111-4111-8111-111111111111'}}})},
    realtime:{setAuth:async token=>assert.equal(token,'qa-only')},channel:(topic,config)=>{assert.match(topic,/^banqi:[a-f0-9]{64}$/);assert.equal(config.config.private,true);return channel;},removeChannel:()=>removed++};}})});
  const stop=await auth.watchRoom('22222222-2222-4222-8222-222222222222',{signal:controller.signal,onSignal:m=>got.push(m),onStatus:()=>{}});
  receive({payload:{kind:'match_changed',version:2,id:'33333333-3333-4333-8333-333333333333'}});
  receive({payload:{kind:'match_changed',version:3,board:[]}});receive({payload:{kind:'match_changed',version:3,id:'bad'}});
  assert.deepEqual(got,[{kind:'match_changed',version:2}]);controller.abort();receive({payload:{kind:'match_changed',version:4}});assert.equal(got.length,1);await stop();assert.equal(removed,1);assert.equal(clients,1);
});
function clock(){let now=0,id=0;const jobs=new Map();return {schedule:(fn,ms)=>{jobs.set(++id,{fn,at:now+ms});return id;},cancel:k=>jobs.delete(k),jobs,
  async advance(ms){const end=now+ms;for(let limit=0;limit<100;limit++){const next=[...jobs].filter(([,j])=>j.at<=end).sort((a,b)=>a[1].at-b[1].at)[0];if(!next)break;now=next[1].at;jobs.delete(next[0]);await next[1].fn();await tick();}now=end;}};}
test('Quiet connection: one channel, no idle HTTP, version coalescing and reconnect',async t=>{
  const {createQuietSync}=await import('../../js/online-sync.mjs');const time=clock();let callbacks,opens=0,closes=0,live=0,max=0,reconciles=0;const hints=[];
  const q=createQuietSync({...time,random:()=>.5,auth:{watchRoom:async(id,c)=>{callbacks=c;opens++;max=Math.max(max,++live);return async()=>{closes++;live--;};}},onReconcile:()=>reconciles++,onSignal:s=>hints.push(s)});t.after(()=>q.stop());
  q.update('room',{match_changed:4});await tick();callbacks.onStatus('SUBSCRIBED');
  await t.test('90 seconds idle has no timer/fetch; duplicate subscribe reconciles once',async()=>{
    callbacks.onStatus('SUBSCRIBED');await time.advance(90000);assert.equal(reconciles,1);assert.equal(hints.length,0);assert.equal(time.jobs.size,0);assert.equal(opens,1);
  });
  await t.test('Duplicate/old/burst signals coalesce; own committed version causes no fetch',async()=>{
    for(const version of [3,4,5,5,6])callbacks.onSignal({kind:'match_changed',version});await time.advance(80);
    assert.deepEqual(hints,[{kind:'match_changed',version:6}]);callbacks.onSignal({kind:'match_changed',version:6});await time.advance(100);assert.equal(hints.length,1);
    callbacks.onSignal({kind:'match_changed',version:7});q.update('room',{match_changed:7});await time.advance(100);assert.equal(hints.length,1);
  });
  await t.test('Hidden/foreground/offline destroys old channel, one reconcile per new subscription',async()=>{
    const old=callbacks;q.setVisible(false);await tick();assert.equal(live,0);old.onSignal({kind:'match_changed',version:99});
    q.setVisible(true);await tick();callbacks.onStatus('SUBSCRIBED');assert.equal(reconciles,2);
    q.setOnline(false);await tick();q.setOnline(true);await tick();callbacks.onStatus('SUBSCRIBED');assert.equal(reconciles,3);assert.equal(max,1);
  });
  await t.test('Connection error retries WebSocket with backoff, never an HTTP interval',async()=>{
    callbacks.onStatus('CHANNEL_ERROR');await tick();const before=reconciles;await time.advance(999);assert.equal(reconciles,before);
    await time.advance(1);await tick();callbacks.onStatus('SUBSCRIBED');assert.equal(reconciles,before+1);q.update(null);await tick();await time.advance(90000);assert.equal(live,0);assert.equal(opens,closes);
  });
});
test('Quiet controllers: own ack no redundant snapshot, new version one fetch, idle and lobby quiet',async t=>{
  const {createMatchController}=await import('../../js/online-match.mjs'),{createLobbyController}=await import('../../js/online-rooms.mjs');
  const E=await import('../../js/engine.mjs'),{publicSnapshot}=await import('../../supabase/functions/banqi-match/engine-adapter.mjs');
  const time=clock(),calls=[];let state=E.createGame({firstPlayer:0}),version=0,event=null;
  const match=()=>({roomId:'22222222-2222-4222-8222-222222222222',player:0,version,snapshot:publicSnapshot(state),event});
  const auth={ensureIdentity:async()=>({id:'11111111-1111-4111-8111-111111111111'}),matchAction:async body=>{calls.push(body);if(body.op==='act'){const next=E.applyAction(state,state.turn,body.action);state=next.state;event=next.event;version++;}return {ok:true,match:match()};}};
  const c=createMatchController({...time,auth});t.after(()=>c.stop());await c.start();
  await time.advance(90000);assert.equal(calls.length,1);assert.equal(time.jobs.size,0);
  c.act({type:'flip',at:'a1'});await tick();assert.equal(calls.length,2);assert.equal(c.snapshot().match.version,1);assert.equal(c.snapshot().ready,true);
  const next=E.applyAction(state,1,{type:'flip',at:'b1'});state=next.state;event=next.event;version=2;
  c.invalidate(2);await tick();await time.advance(90000);assert.equal(calls.length,3);assert.equal(c.snapshot().match.version,2);
  c.setVisible(false,false);await c.setVisible(true,false);assert.equal(calls.length,3);c.invalidate();await tick();assert.equal(calls.length,4);
  let lobbyCalls=0;const lobby=createLobbyController({...time,quiet:true,auth:{ensureIdentity:auth.ensureIdentity,roomAction:async()=>{lobbyCalls++;return {ok:true,room:null};}}});t.after(()=>lobby.stop());
  await lobby.start();await time.advance(90000);assert.equal(lobbyCalls,1);lobby.invalidate();await tick();assert.equal(lobbyCalls,2);
});
