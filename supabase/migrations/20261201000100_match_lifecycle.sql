-- Additive lifecycle only: preserve existing move transactions, seats and receipts.
begin;
select pg_advisory_xact_lock(5020001);
create function public.banqi_match_lifecycle(p_uid uuid,p_command jsonb) returns jsonb
language plpgsql security definer set search_path='' as $fn$
declare r banqi_private.rooms; g banqi_private.game_state; receipt banqi_private.match_receipts;
  op text:=p_command->>'op'; rid uuid; member uuid; seat integer; wait integer;
  outcome jsonb; response jsonb;
begin
  if p_uid is null or op is null or op not in ('resign','dismiss') or
    jsonb_typeof(p_command)<>'object' or not p_command ?& array['op','roomId','requestId','baseVersion'] or
    (p_command-array['op','roomId','requestId','baseVersion'])<>'{}'::jsonb then
    return jsonb_build_object('ok',false,'error','INVALID_INPUT'); end if;
  rid:=(p_command->>'requestId')::uuid;
  if rid is null or (p_command->>'baseVersion')::bigint<0 then
    return jsonb_build_object('ok',false,'error','INVALID_INPUT'); end if;
  wait:=banqi_private.lobby_limit('match:'||p_uid::text,60,120);
  if wait>0 then return jsonb_build_object('ok',false,'error','RATE_LIMIT','retryAfter',wait); end if;
  select * into r from banqi_private.rooms where id=(p_command->>'roomId')::uuid;
  if not found or (r.host_uid<>p_uid and r.guest_uid is distinct from p_uid) then
    return jsonb_build_object('ok',false,'error','NOT_FOUND'); end if;
  for member in select x from unnest(array[r.host_uid,r.guest_uid]) x where x is not null order by x loop
    perform pg_advisory_xact_lock(hashtextextended(member::text,5101));
  end loop;
  select * into r from banqi_private.rooms where id=r.id for update;
  if r.host_uid<>p_uid and r.guest_uid is distinct from p_uid then
    return jsonb_build_object('ok',false,'error','NOT_FOUND'); end if;
  seat:=case when r.host_uid=p_uid then 0 else 1 end;
  select * into receipt from banqi_private.match_receipts where uid=p_uid and room_id=r.id and request_id=rid;
  if found then
    if receipt.command<>p_command then return jsonb_build_object('ok',false,'error','REQUEST_CONFLICT'); end if;
    return receipt.response;
  end if;
  if (select count(*) from banqi_private.match_receipts where room_id=r.id)>=16384 then
    return jsonb_build_object('ok',false,'error','RECEIPT_LIMIT'); end if;
  select * into g from banqi_private.game_state where room_id=r.id for update;
  if g.room_id is null then return jsonb_build_object('ok',false,'error','NOT_READY'); end if;
  if op='resign' and (r.status<>'active' or g.state->>'status'<>'playing') then
    return jsonb_build_object('ok',false,'error','GAME_OVER'); end if;
  if op='dismiss' and (r.status<>'finished' or g.state->>'status'<>'finished') then
    return jsonb_build_object('ok',false,'error','NOT_READY'); end if;
  if (p_command->>'baseVersion') is null or g.version<>(p_command->>'baseVersion')::bigint then
    return jsonb_build_object('ok',false,'error','STALE_VERSION'); end if;
  if op='resign' then
    -- Server determines winner from immutable seats, never from client input.
    outcome:=jsonb_build_object('outcome','win','winner',1-seat,'reason','resignation');
    update banqi_private.game_state set
      state=jsonb_set(jsonb_set(state,'{status}','"finished"'),'{result}',outcome),
      public_snapshot=jsonb_set(jsonb_set(jsonb_set(jsonb_set(public_snapshot,
        '{status}','"finished"'),'{result}',outcome),'{chase,warnings}','[]'),'{chase,drawDeferred}','[]'),
      public_event=null,version=version+1,updated_at=clock_timestamp()
      where room_id=r.id returning * into g;
    update banqi_private.rooms set status='finished' where id=r.id;
    update banqi_private.match_members set active=false where room_id=r.id;
    response:=jsonb_build_object('ok',true,'match',jsonb_build_object('roomId',r.id,'player',seat,
      'version',g.version,'snapshot',g.public_snapshot,'event',null));
  else
    -- The receipt also records this user's explicit dismissal, without deleting history.
    response:=jsonb_build_object('ok',true,'match',null);
  end if;
  insert into banqi_private.match_receipts(uid,room_id,request_id,command,response) values(p_uid,r.id,rid,p_command,response);
  return response;
end
$fn$;

create function public.banqi_match_find(p_uid uuid) returns jsonb
language plpgsql security definer set search_path='' as $fn$
declare context jsonb;
begin
  context:=public.banqi_match_read(p_uid,'{"op":"getMine"}'::jsonb);
  -- Consider only the latest candidate, not an older finished game after dismissal.
  if context->>'ok'='true' and context->'state'->>'status'='finished' and exists(
    select 1 from banqi_private.match_receipts where uid=p_uid and room_id=(context->>'roomId')::uuid
      and command->>'op'='dismiss') then return jsonb_build_object('ok',true,'match',null); end if;
  return context;
end
$fn$;
revoke all on function public.banqi_match_lifecycle(uuid,jsonb) from public,anon,authenticated;
revoke all on function public.banqi_match_find(uuid) from public,anon,authenticated;
grant execute on function public.banqi_match_lifecycle(uuid,jsonb) to service_role;
grant execute on function public.banqi_match_find(uuid) to service_role;
commit;
