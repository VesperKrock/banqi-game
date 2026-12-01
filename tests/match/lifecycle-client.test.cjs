const test=require('node:test'),assert=require('assert/strict');
const tick=()=>new Promise(r=>setImmediate(r));
test('Client lifecycle: exact retry, dismissal and foreground read coalescing',async t=>{
 const {createMatchController}=await import('../../js/online-match.mjs'),{createServerGame,publicSnapshot}=await import('../../supabase/functions/banqi-match/engine-adapter.mjs');
 const state=createServerGame(),roomId='11111111-1111-4111-8111-111111111111',uid='22222222-2222-4222-8222-222222222222';
 const m0={roomId,player:0,version:0,snapshot:publicSnapshot(state),event:null},ended={...m0,version:1,snapshot:publicSnapshot({...state,status:'finished',result:{outcome:'win',winner:1,reason:'resignation'}})};
 const disk=new Map(),storage={getItem:k=>disk.get(k),setItem:(k,v)=>disk.set(k,v),removeItem:k=>disk.delete(k)};
 let current=m0,hold,drop=false;const calls=[];
 const auth={ensureIdentity:async()=>({id:uid}),matchAction:async b=>{calls.push(structuredClone(b));if(b.op==='resign'){current=ended;if(drop)return new Promise(()=>{});return {ok:true,match:ended};}if(b.op==='dismiss'){current=null;return {ok:true,match:null};}if(hold)return new Promise(r=>{hold=()=>r({ok:true,match:current});});return {ok:true,match:current};}};
 const c=createMatchController({auth,storage});t.after(()=>c.stop());await c.start();
 await t.test('Repeated foreground/reconcile requests share one read and remain locked',async()=>{
  c.setVisible(false,false);c.setVisible(true,false);hold=true;const n=calls.length;c.invalidate();await tick();c.invalidate();c.invalidate();c.setVisible(true,false);assert.equal(c.snapshot().ready,false);assert.equal(calls.length,n+1);
  const release=hold;hold=false;release();await tick();assert.equal(c.snapshot().ready,true);assert.equal(calls.length,n+1);
 });
 await t.test('Interrupted resign replays same UUID/payload, not a second result',async()=>{
  drop=true;assert.equal(c.resign(),true);await tick();assert.equal(c.resign(),false);const command=calls.at(-1);c.setOnline(false,false);drop=false;c.setOnline(true,false);c.invalidate();await tick();
  assert.deepEqual(calls.filter(b=>b.op==='resign'),[command,command]);assert.equal(c.snapshot().match.snapshot.result.winner,1);assert.equal(c.snapshot().ready,true);assert.equal(disk.size,0);
 });
 await t.test('Explicit dismissal clears current match; next lobby can load without reopening result',async()=>{
  assert.equal(c.dismiss(),true);await tick();assert.equal(c.snapshot().match,null);assert.equal(c.snapshot().dismissed,true);assert.equal(c.snapshot().ready,true);c.stop();await c.start();assert.equal(c.snapshot().match,null);
 });
});
