# R5-03B — Online lifecycle

Baseline: `43a0fe5`. Online remains experimental in the normal three-mode selector.
No engine, Bot, Quiet Sync protocol, assets or layout changes.

## Behaviour and authority

Either seated player can confirm **Chịu thua** in Settings. The server assigns
the opponent as winner; visibility, connectivity and exiting the Online view
never imply resignation. Finished games release active membership claims.
**Về phòng chờ Online** dismisses the result for that user and restores a fresh
lobby without automatically creating a room. History and receipts remain stored.

The strict commands `resign` and `dismiss` contain only `op`, `roomId`,
`requestId` and `baseVersion`. JWT identity, membership, row locks, CAS and exact
receipt replay prevent spoofed winners, double submissions and conflicting
retries. A resignation increments the version once; a dismissal changes no game
state. A lost resignation ACK can be retried after reload using the same receipt.
Public snapshots never include identities of face-down pieces.

Foreground recovery keeps the existing board images and turn text while input
is locked until verified. Duplicate foreground/subscription refresh requests
coalesce; real new-version hints can still require a subsequent read. No periodic
HTTP polling was added. The private recipient Broadcast policy is unchanged.

## Deployment and operations

The additive migration `20261201000100_match_lifecycle.sql` and `banqi-match`
Edge Function were deployed after targeted checks and a migration dry run.
`banqi_match_lifecycle` and `banqi_match_find` are service-role-only definer
functions with an empty search path. The live audit confirmed no anon/authenticated
execute permission, FORCE RLS on private tables and no private-state publication.
No existing migration, engine or private Broadcast permission was changed.

Keep the new migration and durable receipts when rolling back frontend/Edge code;
do not reset tables. Previously opened clients may need a reload to understand
the new resignation result. A lost anonymous browser identity cannot reclaim a
seat here. There is no abandonment timer, automatic rematch, Elo or account recovery.

## Verification

- **17 distinct targeted tests PASS**: SQL/client 11, JWT/HTTP 1, browser 5.
  The final five browser tests supersede the earlier four, not an additional suite.
- Retained live lifecycle/security evidence: **17 checks PASS** on existing QA
  identities, including outsider denial, forged result denial, terminal race,
  exact replay, both-seat results, freed claims, reload after lost ACK and dismissal.
- Additional affected transition: **9 checks PASS**, same two Chrome profiles,
  finished result → close/reopen → lobby → new code → join → Start → legal move,
  without reload. The one new QA room was finished and dismissed by both users.
- Foreground evidence: one snapshot read, unchanged image nodes and turn text,
  locked input before verification. Idle measurements recorded zero HTTP reads.
- The apparent Start blocker was a QA wait bug: it checked enabled but not visible.
  Start was hidden while the room was still waiting for the second seat. Waiting
  for visible **and** enabled resolved it; the hidden control cannot submit.
- No application console/JS/404 errors in the final live flow. Intentional canceled
  `net::ERR_ABORTED` requests are recorded separately, not counted as app failures.

Evidence stays under ignored `.local-qa/r5-03b/`, including all earlier failures.
No full regression, Bot benchmark or previous backend gate was repeated for this
resume. Historical regression remains **557/559**, with Drag recheck **11/11**;
this release does not claim a new full-suite PASS. Browser QA uses real Chrome
processes with independent persistent profiles; physical phones were not tested.
