const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),{randomUUID,createHash}=require('node:crypto');
const {PGlite}=require('../foundation/deps.cjs')('@electric-sql/pglite');
test('Quiet Broadcast: member receive only, no former-member delivery, commit-only minimal payload',async t=>{
  const db=new PGlite();t.after(()=>db.close());const ids=Array.from({length:4},randomUUID);
  await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;
    create schema auth;create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    grant usage on schema auth to authenticated,anon;
    create schema realtime;create table realtime.messages(id bigint generated always as identity,payload jsonb,event text,topic text,private boolean,extension text default 'broadcast');
    alter table realtime.messages enable row level security;
    grant usage on schema realtime to authenticated,anon;grant select,insert on realtime.messages to authenticated,anon;
    grant usage on all sequences in schema realtime to authenticated,anon;
    create function realtime.topic() returns text language sql stable as $$select current_setting('realtime.topic',true)$$;
    create function realtime.send(payload jsonb,event text,topic text,private boolean) returns void language sql as $$insert into realtime.messages(payload,event,topic,private) values($1,$2,$3,$4)$$;`);
  for(const uid of ids)await db.query('insert into auth.users values($1)',[uid]);
  for(const file of ['20261124000100_r5_00_foundation.sql','20261125000100_r5_01_lobbies.sql','20261125000200_r5_02a_match.sql','20261127000100_quiet_sync.sql','20261127000200_quiet_auth_probe.sql'])await db.exec(fs.readFileSync('supabase/migrations/'+file,'utf8'));
  const call=async(i,action,code=null,room=null,revision=null)=>(await db.query('select public.banqi_room_action($1,$2,$3,$4,$5,$6) as r',[ids[i],action,action==='getMine'?null:randomUUID(),code,room,revision])).rows[0].r;
  const room=(await call(0,'create')).room;await call(1,'join',room.code);
  const topic=i=>'banqi:'+createHash('sha256').update(room.roomId+':'+ids[i]).digest('hex');
  const allowed=async(i,channel)=>{await db.query("select set_config('request.jwt.claim.sub',$1,false)",[ids[i]]);return (await db.query('select public.banqi_sync_allowed($1) as yes',[channel])).rows[0].yes;};
  await t.test('Only matching authenticated UID and room receive their recipient channel',async()=>{
    assert.equal(await allowed(0,topic(0)),true);assert.equal(await allowed(1,topic(1)),true);
    assert.equal(await allowed(2,topic(0)),false);assert.equal(await allowed(2,topic(2)),false);assert.equal(await allowed(0,topic(1)),false);
  });
  await t.test('Signal schema has only kind/version, private=true; never row or board',async()=>{
    const rows=(await db.query('select * from realtime.messages')).rows;assert.equal(rows.length,3);
    for(const r of rows){assert.deepEqual(Object.keys(r.payload).sort(),['kind','version']);assert.equal(r.private,true);assert.equal(r.event,'changed');assert.ok([topic(0),topic(1)].includes(r.topic));}
  });
  await t.test('Departed guest: join denied and cached old channel gets no later signals',async()=>{
    await call(1,'leave',null,room.roomId,1);assert.equal(await allowed(1,topic(1)),false);
    const before=(await db.query('select count(*)::int as n from realtime.messages where topic=$1',[topic(1)])).rows[0].n;
    await call(2,'join',room.code);assert.equal((await db.query('select count(*)::int as n from realtime.messages where topic=$1',[topic(1)])).rows[0].n,before);
    const other=(await call(3,'create')).room;await call(1,'join',other.code);assert.equal(await allowed(1,topic(1)),false);
  });
  await t.test('Authenticated client cannot insert a forged notification or read other recipient',async()=>{
    await db.query("insert into realtime.messages(topic,extension) values($1,'broadcast')",[topic(0)]);
    await db.query("select set_config('request.jwt.claim.sub',$1,false),set_config('realtime.topic',$2,false)",[ids[0],topic(0)]);
    await db.exec('set role authenticated');
    try{
      assert.equal((await db.query('select * from realtime.messages where private is null')).rows.length,1,'Realtime probe without private column is authorized');
      await assert.rejects(db.query("insert into realtime.messages(payload,event,topic,private) values('{}','changed',$1,true)",[topic(0)]),/row-level security/);
      await db.query("select set_config('realtime.topic',$1,false)",[topic(1)]);assert.equal((await db.query('select * from realtime.messages')).rows.length,0);
    }finally{await db.exec('reset role');}
  });
  await t.test('Rollback removes both write and notification; replay/no version change is quiet',async()=>{
    const before=(await db.query('select count(*)::int as n from realtime.messages')).rows[0].n;
    await db.exec('begin');await db.query('update banqi_private.rooms set lobby_revision=lobby_revision+1 where id=$1',[room.roomId]);await db.exec('rollback');
    assert.equal((await db.query('select count(*)::int as n from realtime.messages')).rows[0].n,before);
    await db.query('update banqi_private.rooms set lobby_revision=lobby_revision where id=$1',[room.roomId]);
    assert.equal((await db.query('select count(*)::int as n from realtime.messages')).rows[0].n,before);
  });
  await t.test('Game version change emits once per current recipient; duplicate write is quiet',async()=>{
    await db.query("insert into banqi_private.game_state(room_id,state) values($1,'{}')",[room.roomId]);
    const n=(await db.query("select count(*)::int as n from realtime.messages where payload->>'kind'='match_changed'")).rows[0].n;assert.equal(n,2);
    await db.query('update banqi_private.game_state set version=version where room_id=$1',[room.roomId]);
    assert.equal((await db.query("select count(*)::int as n from realtime.messages where payload->>'kind'='match_changed'")).rows[0].n,n);
    await db.query('update banqi_private.game_state set version=1 where room_id=$1',[room.roomId]);
    assert.equal((await db.query("select count(*)::int as n from realtime.messages where payload->>'kind'='match_changed'")).rows[0].n,n+2);
  });
});
