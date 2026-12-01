const test=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),{randomUUID}=require('crypto');
const {PGlite}=require('../foundation/deps.cjs')('@electric-sql/pglite');
test('Lifecycle transactions: terminal CAS, receipts, projection and released membership',async t=>{
 const db=new PGlite();t.after(()=>db.close());const ids=Array.from({length:3},randomUUID);
 await db.exec('create role anon;create role authenticated;create role service_role bypassrls;create schema auth;create table auth.users(id uuid primary key)');
 for(const id of ids)await db.query('insert into auth.users values($1)',[id]);
 for(const f of ['20261124000100_r5_00_foundation.sql','20261125000100_r5_01_lobbies.sql','20261125000200_r5_02a_match.sql','20261201000100_match_lifecycle.sql'])await db.exec(fs.readFileSync('supabase/migrations/'+f,'utf8'));
 const {executeMatch}=await import('../../supabase/functions/banqi-match/service.mjs'),{publicSnapshot,prepareAction}=await import('../../supabase/functions/banqi-match/engine-adapter.mjs'),{readMatch}=await import('../../js/online-match.mjs');
 const admin={rpc:async(name,args)=>({data:(await db.query(`select public.${name}(${Object.keys(args).map((n,i)=>n+'=>$'+(i+1)).join(',')}) as r`,Object.values(args))).rows[0].r})};
 const call=(i,b)=>executeMatch(admin,ids[i],b);
 const lobby=async(i,a,r={})=>(await db.query('select public.banqi_room_action($1,$2,$3,$4,$5,$6) as r',[ids[i],a,a==='getMine'?null:randomUUID(),r.code??null,r.roomId??null,r.revision??null])).rows[0].r;
 const room=(await lobby(0,'create')).room;await lobby(1,'join',{code:room.code});
 const initial=await call(0,{op:'start',roomId:room.roomId,requestId:randomUUID()}),cmd={op:'resign',roomId:room.roomId,requestId:randomUUID(),baseVersion:0};let ended;
 await t.test('Strict contract rejects winner/state/seat spoof; outsider cannot terminate',async()=>{
  for(const extra of [{winner:0},{player:1},{result:{}},{privateState:{}},{action:{type:'flip',at:'a1'}}])assert.equal((await call(0,{...cmd,...extra})).error,'INVALID_INPUT');
  assert.equal((await call(2,cmd)).error,'NOT_FOUND');assert.equal((await call(0,{...cmd,baseVersion:8})).error,'STALE_VERSION');
 });
 await t.test('Simultaneous resign and prepared move: exactly one terminal commit',async()=>{
  const raw=(await admin.rpc('banqi_match_read',{p_uid:ids[0],p_command:{op:'snapshot',roomId:room.roomId}})).data;
  const actor=raw.state.turn,action={type:'flip',at:'a1'},candidate=prepareAction(raw.state,actor,action);
  const result=await Promise.all([call(0,cmd),call(1,{...cmd,requestId:randomUUID()}),admin.rpc('banqi_match_commit',{p_uid:ids[actor],p_command:{op:'act',roomId:room.roomId,requestId:randomUUID(),baseVersion:0,action},p_revision:raw.revision,p_state:candidate.candidateState,p_snapshot:candidate.snapshot,p_event:candidate.event})]);
  ended=result[0];assert.equal(ended.ok,true);assert.equal(result[1].error,'GAME_OVER');assert.equal(result[2].data.error,'GAME_OVER');assert.equal(ended.match.version,1);
  assert.deepEqual(ended.match.snapshot.result,{outcome:'win',winner:1,reason:'resignation'});
 });
 await t.test('Resignation preserves hidden board and agrees with engine public projection',async()=>{
  const raw=(await db.query('select state from banqi_private.game_state where room_id=$1',[room.roomId])).rows[0].state;
  assert.deepEqual(publicSnapshot(raw),ended.match.snapshot);assert.deepEqual(ended.match.snapshot.board,initial.match.snapshot.board);assert.equal(ended.match.event,null);
  assert.equal(readMatch(ended.match).snapshot.result.reason,'resignation');
  assert.deepEqual((await call(1,{op:'snapshot',roomId:room.roomId})).match.snapshot,ended.match.snapshot);
  for(const p of ended.match.snapshot.board)assert.deepEqual(p,{occupied:true,faceDown:true});
 });
 await t.test('Lost ACK exact replay and changed-payload conflict never alter terminal result',async()=>{
  assert.deepEqual(await call(0,cmd),ended);assert.equal((await call(0,{...cmd,baseVersion:1})).error,'REQUEST_CONFLICT');
  assert.equal((await db.query('select count(*)::int as n from banqi_private.match_receipts where command->>\'op\'=\'resign\'')).rows[0].n,1);
 });
 await t.test('Client roles cannot invoke lifecycle/find or read private rows',async()=>{
  for(const role of ['anon','authenticated']){await db.exec('set role '+role);try{await assert.rejects(db.query('select public.banqi_match_lifecycle($1,$2)',[ids[0],cmd]),/permission denied/);await assert.rejects(db.query('select public.banqi_match_find($1)',[ids[0]]),/permission denied/);await assert.rejects(db.query('select * from banqi_private.match_receipts'),/permission denied/);}finally{await db.exec('reset role');}}
 });
 const dismiss={op:'dismiss',roomId:room.roomId,requestId:randomUUID(),baseVersion:1};
 await t.test('Dismiss is personal, replayable, preserves history and frees new lobby',async()=>{
  assert.deepEqual(await call(0,dismiss),{ok:true,match:null});assert.deepEqual(await call(0,dismiss),{ok:true,match:null});assert.deepEqual(await call(0,{op:'getMine'}),{ok:true,match:null});
  assert.equal((await call(1,{op:'getMine'})).match.roomId,room.roomId);assert.equal((await call(0,cmd)).match.version,1);
  assert.equal((await db.query('select count(*)::int n from banqi_private.match_members where active')).rows[0].n,0);
  const r=(await lobby(0,'create')).room;assert.notEqual(r.code,room.code);await lobby(1,'join',{code:r.code});
  assert.equal((await call(0,{op:'start',roomId:r.roomId,requestId:randomUUID()})).ok,true);
  assert.equal((await call(0,{...dismiss,roomId:r.roomId,requestId:randomUUID(),baseVersion:0})).error,'NOT_READY');
  assert.equal((await call(1,{op:'getMine'})).match.roomId,r.roomId);
  // An engine-completed candidate exercises the same dismissal path, not a new rule.
  const {fixture}=require('../helpers/bot-fixtures.cjs');const state=fixture({a1:['red','pawn'],b1:['black','general']});
  await db.query('update banqi_private.game_state set state=$1,public_snapshot=$2 where room_id=$3',[state,publicSnapshot(state),r.roomId]);
  const finished=await call(0,{op:'act',roomId:r.roomId,requestId:randomUUID(),baseVersion:0,action:{type:'move',from:'a1',to:'b1'}});
  assert.equal(finished.match.snapshot.status,'finished');assert.equal(finished.match.snapshot.result.reason,'all_pieces_captured');
  await call(0,{...dismiss,roomId:r.roomId,requestId:randomUUID()});assert.deepEqual(await call(0,{op:'getMine'}),{ok:true,match:null});assert.equal((await lobby(0,'create')).ok,true);
 });
});
