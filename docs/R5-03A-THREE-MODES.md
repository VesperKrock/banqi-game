# R5-03A — Three modes and lobby recovery

Baseline: `8248fbb`. The normal URL now offers Hai người cùng máy, Solo với Bot,
and Online (2 người) · Thử nghiệm in the same selector. Online modules, SDK,
Auth and Realtime load only after choosing Online; the old `?onlinePreview=1`
entry remains supported.

## Fix and ownership

The roomless guest bug was reproduced before editing, in two independent Chrome
profiles: hidden → visible left the lobby paused and Join disabled. Controllers
suppressed foreground refresh while Quiet Sync had no room/channel to reconcile.
Foreground/reconnect now performs one authenticated reconciliation in that case.
For an existing room, the private subscription remains responsible for recovery.
The paused state also exposes Retry. No interval polling was added.

`offline.mjs` owns the single mode-change coordinator. Opening Online suspends
the local Bot without resetting its game. Closing a waiting lobby restores the
previous mode; reopening restores membership without cancelling the room.
The selector remains enabled during Online play. Exiting requires confirmation
that the server game persists, releases board ownership, and restores the saved
local/solo game. Switching local ↔ solo retains the existing new-game confirmation.
Duplicate Help/Settings Online entry buttons were removed; Settings retains refresh
while playing Online. Queued dialog-close events cannot close a reopened lobby.

No backend, engine, Bot/Worker, Quiet Sync protocol, SVG/SFX or CSS changes.

## Targeted evidence

Logs are retained under `.local-qa/r5-03a/`:

- `reproduction.json`: original paused/disabled bug confirmed.
- `browser-01.log`: **23/23 PASS**, covering roomless foreground/reconnect,
  three choices/lazy loading, reopen/focus, ownership/confirmation, private face
  projection, touch Drag, Soul Fade, and mobile/desktop viewports.
- `solo.log` and `real-solo-02.log`: **2/2 PASS** for Bot suspension/restoration,
  saved local state and a real Solo response without Online network traffic.
- `live-1796069181546.json`: real create/join after guest foreground, reload and
  reconnect; host self-join cannot claim guest; third existing identity rejected.
  The final assertion compared JSON key order; subsequent checks use deep equality.
- `live-1796069303102.json`: both users played legal flips in the same existing
  game; **8 seconds idle, zero HTTP reads, one private channel per client**;
  390×844, 800×360, 844×390 show 32 cells without page scroll. Returning Offline
  removes the channel and stops reads. Earlier input timing in the QA runner was
  corrected to wait for the existing animation before sending another click.
- `live-1796069386196.json`: remaining console gate **PASS**, same source hashes,
  profiles and game. The prior broad error collector had counted a CDP
  `Network.loadingFailed` with `net::ERR_ABORTED`, `cancelled=true` as an application
  error. It remains recorded explicitly. There were no JS exceptions, console
  errors or 404s; only that cancelled request is classified separately.

Total: **25 distinct targeted tests PASS**. No full regression, backend/security
suite or Bot benchmark was rerun. Old 65-second Quiet Sync evidence remains valid
for its unchanged implementation. Historical full regression remains **557/559**,
Drag recheck **11/11**, not a full-suite PASS claim.

Live QA reused one free existing identity and created one independent guest once;
subsequent checks reused those same profiles and room. The single new room became
active and is retained (no waiting room remains to cancel). No existing active
game was deleted. Final commit/Pages evidence is recorded in the ignored checkpoint.

Changed files: `index.html`, `js/app.js`, `js/offline.mjs`, `js/online-lobby.mjs`,
`tests/match/client-browser.test.cjs`, `tests/rooms/browser.test.cjs`,
`tests/rooms/modes.test.cjs`, `tests/rooms/modes-live.cjs`, and this report.

Limitations: automated Chrome/emulation, not physical phones or Safari. No R5-03B
resign/abandon/timeout/cleanup features; Online remains labelled experimental.
