# R5-02B Quiet Sync

Resumed from `d017e4e`; supersedes the 3-second polling description in
[the original client report](R5-02B-ONLINE-CLIENT.md). Gameplay remains preview-only.

## Synchronization and authorization

The preview lobby and match share one private Broadcast channel per client/room.
The existing Auth singleton verifies the user and supplies the JWT. The topic is
SHA-256(room UUID + ':' + authenticated UID); the hash is not an authorization
boundary. RLS verifies the current membership and exact recipient topic.

Commit triggers send only `kind` and `version`, separately to current recipients.
Supabase adds a random message `id`; the client validates/discards that transport
metadata. No board, event, invite code, user ID, seed or private state is sent.
Recipient channels prevent future delivery to a departed guest even if their
old socket authorization is cached. There are at most two sends per room commit.

Only a newer version, subscription/reconnect, or explicit refresh requests a
snapshot. Own mutation ACKs supply committed state without another snapshot.
Duplicate hints coalesce. Hidden/offline/exit/finished states remove subscriptions;
socket failures lock input and retry with backoff/jitter, with no HTTP polling
fallback. Interrupted mutations retain their exact request ID/body/baseVersion.

`20261127000200_quiet_auth_probe.sql` is a production compatibility correction,
not a temporary permission grant: Realtime's authorization probe populates topic
and extension, but not `private`. The policy retains exact topic/member checks;
transport remains private. No INSERT/UPDATE/DELETE policy exists. The membership
helper is executable only by authenticated users (returns a boolean); the trigger
function is not client-executable. Private tables are not published.

## Evidence

Reused logs under `.local-qa/r5-02b-quiet-sync/`; no old suite/backend gate rerun:

- **51 targeted tests PASS**: `client-final.log` 20, `sql-02.log` 7,
  `browser-02.log` 14, `lobby-transport.log` 10. Counts do not add overlapping runs.
- `live-1795789718585.json`: member access; denied outsider/other-room/departed
  users and forged JWT; denied client publishing; no private delivery to a public
  topic or departed cached socket. Its final payload assertion identified the
  generated message UUID, corrected and verified in the following evidence.
- `live-1795789912759.json`: final production hashes match; **65 seconds idle,
  zero HTTP reads**, one channel per browser, own ACK zero extra reads, opponent
  commit exactly one read, reconnect exactly one fresh read and no channel overlap.
  Uses three existing QA identities, no new accounts. Broadcast frame count in
  the report excludes binary frames; delivery is proved by version convergence
  and the measured HTTP reads, not that counter.
- `final-audit.log`: read-only live catalog audit on 2026-12-01 confirms both
  migrations, receive-only member RLS, no trial grants or private publications.

Original 103-test evidence remains available for unchanged functionality.
Baseline full regression remains **557/559**, Drag recheck **11/11**; this is not
a claim that the full suite passed. No Bot benchmark or backend gameplay changes.

Pages verification and final commit are recorded in the ignored checkpoint and
public report. Automated Chrome checks do not replace real-device/Safari testing.
No R5-03 features or official Online rollout are included.
