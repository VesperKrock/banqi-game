-- Realtime's authorization probe sets topic/extension, not private.
-- Private transport is enforced by channel config and realtime.send(...,true).
-- Keep exact recipient membership and read-only authorization on the probe.
begin;
select pg_advisory_xact_lock(5020001);
alter policy banqi_receive_commit on realtime.messages
  using (extension='broadcast' and topic=(select realtime.topic())
    and public.banqi_sync_allowed((select realtime.topic())));
commit;
