-- Only authenticated members receive tiny commit notifications. No game rows
-- are published; recipient-specific topics also stop delivery to a departed
-- member whose old Realtime authorization may still be cached.
begin;
select pg_advisory_xact_lock(5020001);
do $guard$
begin
  if exists(select 1 from pg_policies where schemaname='realtime' and tablename='messages') then
    raise exception 'Inspect existing Realtime policies before enabling Banqi receive access';
  end if;
  if to_regprocedure('realtime.send(jsonb,text,text,boolean)') is null then
    raise exception 'Database Broadcast is required';
  end if;
end
$guard$;

create function public.banqi_sync_allowed(p_topic text) returns boolean
language sql stable security definer set search_path='' as $fn$
  select auth.uid() is not null and exists(
    select 1 from banqi_private.rooms r
    where (r.host_uid=auth.uid() or r.guest_uid=auth.uid())
      and (r.status in ('active','finished') or r.status='waiting' and r.expires_at>now())
      and p_topic='banqi:'||encode(sha256(convert_to(r.id::text||':'||auth.uid()::text,'UTF8')),'hex')
  );
$fn$;
revoke all on function public.banqi_sync_allowed(text) from public,anon,authenticated;
grant execute on function public.banqi_sync_allowed(text) to authenticated;
create policy banqi_receive_commit on realtime.messages for select to authenticated
  using (extension='broadcast' and private and topic=(select realtime.topic())
    and public.banqi_sync_allowed((select realtime.topic())));
-- No INSERT/UPDATE/DELETE policies: a player cannot publish authoritative hints.

create function banqi_private.notify_room_commit() returns trigger
language plpgsql security definer set search_path='' as $fn$
declare rid uuid; kind text; revision bigint; member uuid;
begin
  if tg_table_name='game_state' then
    if tg_op='UPDATE' and new.version=old.version then return new; end if;
    rid:=new.room_id; kind:='match_changed'; revision:=new.version;
  else
    if tg_op='UPDATE' and new.lobby_revision=old.lobby_revision then return new; end if;
    rid:=new.id; kind:='room_changed'; revision:=new.lobby_revision;
  end if;
  for member in select r.host_uid from banqi_private.rooms r where r.id=rid
    union select r.guest_uid from banqi_private.rooms r where r.id=rid and r.guest_uid is not null
  loop
    perform realtime.send(jsonb_build_object('kind',kind,'version',revision),'changed',
      'banqi:'||encode(sha256(convert_to(rid::text||':'||member::text,'UTF8')),'hex'),true);
  end loop;
  return new;
end
$fn$;
revoke all on function banqi_private.notify_room_commit() from public,anon,authenticated;
create trigger banqi_room_commit after insert or update on banqi_private.rooms
  for each row execute function banqi_private.notify_room_commit();
create trigger banqi_match_commit after insert or update on banqi_private.game_state
  for each row execute function banqi_private.notify_room_commit();
commit;
