# Cricket.lk

Ball-by-ball cricket scoring PWA. Installable, no framework, no build
step: `index.html` plus plain script files (see "Code layout").

## Run it

```bash
npx serve .          # or: python3 -m http.server 8080
```

The service worker requires **HTTPS or localhost** — `file://` gives
you the scorer but no install prompt and no offline cache. Don't "fix"
that; it's a platform restriction, not a bug.

## Code layout

`index.html` is just the markup shell; the styles are `css/app.css` and the
code is **classic `<script src>` files, loaded in a fixed order** at the end
of `index.html`:

| File | What's in it |
|---|---|
| `js/reference-data.js` | 1. REFERENCE DATA |
| `js/engine.js` | 2. ENGINE — pure, zero DOM access (the block to port for a native app) |
| `js/engine-history.js` | 2b. ENGINE: records & history — `computeRecords`, partnerships, match-ups, ratings, milestones, badges, chart data (pure too; see "Records & history") |
| `js/storage.js` | 3. STORAGE — `DB` |
| `js/cloud.js` | 4. CLOUD — Supabase, auth, outbox sync, read cache, cloud RPCs |
| `js/ui/state.js` | `state`/`ui`, `load`/`save`/migration/purges, guest data helpers |
| `js/ui/player-ids.js` | who a scorecard name is on this device: `statsOpts`, `statsWho`, `playerNameForId`, `setMatchPlayerId` (see "Player ids") |
| `js/ui/common.js` | `escapeHtml`, theme, `SFX`, name search-selects, back bar |
| `js/ui/chrome.js` | top bar, loading indicators, shared confirmation sheet |
| `js/ui/router.js` | page navigation (routes, history, back interception, unsaved-input checks) |
| `js/ui/menus.js` | sync pill/sheet, side menu |
| `js/ui/screens/*.js` | `home-account`, `clubs` (+ profiles, player modals), `club-tournaments` (+ team builder, the public link page), `premier`, `guest` (teams/players/presets/tournaments), `stats` |
| `js/ui/screens/recently-deleted.js` | deleting a club match / tournament (typed confirmation) and the Admins screen's Recently deleted + restore (see "Deleting club matches & tournaments") |
| `js/ui/screens/records.js`, `player-history.js`, `backup.js` | the Records tab + honours board (`statsMemo`); a player's history, compare, year in review, live records/milestones; CSV and the guest backup |
| `js/ui/match/*.js` | `setup`, `sheets` (opening/batsman/bowler/match options/wicket), `catch-up` (catch up the score), `edit-ball` (edit/add/remove a ball, set the final score by hand), `name-later` (name an unnamed batter/bowler, replace a wrongly picked one), `live`, `result` (+ scorecards, share/export), `charts` (the scorecard's Charts tab, small line charts), `super-over` (start one off a tie, keep its result in the tied match) |
| `js/ui/render.js` | `render()` |
| `js/ui/events.js` | the delegated listeners |
| `js/boot.js` | boot: `load()`, first route + render, `initAuth()`, sync triggers, service worker |
| `js/install-prompt.js` | the phone install banner |

**They're one program, not modules.** Classic scripts share one global scope
— top-level `function`s, `var`s *and* `let`/`const` in one file are visible
in every other — so code calls across files freely, exactly as it did when
this was one inline script (it was split mechanically, byte-for-byte, in
that order). Rules that follow from that:
- **Order matters only for code that runs at load time.** Function bodies can
  use anything from any file, but a top-level statement that runs code (a
  `const X = f()`, an IIFE, `load()`) may only use what earlier files (or
  earlier lines) declared — `function` hoisting doesn't cross files.
  Registering a listener is fine anywhere (its handler runs later). Keep
  run-at-load code in `boot.js`, the last file before the install banner.
- **Top-level names must be unique across all files** (a second `let x`
  anywhere is a SyntaxError that stops that whole file).
- **Adding a file:** add its `<script src>` to `index.html` in the right
  place *and* to `APP_CODE` in `sw.js` (same order). `test.js` fails if the
  two lists differ, and inlines every file (in order) before handing the page
  to jsdom, so tests see exactly what the browser runs.
- Not ES modules on purpose: `import`/`export` would mean wiring hundreds of
  cross-references (render ↔ cloud ↔ screens) by hand, break `file://` (module
  scripts need CORS) and the `win.X`/injected-script access `test.js` relies on.
- The numbered section headings below still exist, at the top of their files.

Sections, in load order:

1. **`REFERENCE DATA`** — `WICKET_LABELS` (dismissal display strings),
   `DEFAULT_POINTS_PRESETS` (the built-in MVP points presets — see "Stats &
   MVP" below), `DEFAULT_MATCH_PRESETS`/`DEFAULT_TOURNAMENT_PRESETS`, the
   built-in presets seeded into storage on first run, and `THEME_PRESETS`
   (the Settings screen's theme gallery — see "Theme & sound" below).
2. **`ENGINE`** — pure functions, zero DOM access: `createInnings`,
   `createMatch`, `recordBall`, `checkInningsComplete`,
   `startSecondInnings`, `matchResult`, `afterBall`, small utilities
   (`oversDisplay`, `runRate`, `requiredRunRate`, `swapStrike`,
   `pendingBatsmanSlot`), plus a cross-match aggregation group added for
   stats/MVP/standings: `calcPlayerPoints`, `aggregatePlayerStats`,
   `pickMatchMOTM`, `computeStandings` (see "Stats & MVP" below). This
   whole section is the block to port if you ever build a native app —
   it still does zero DOM access.
3. **`STORAGE`** — a `DB` wrapper: tries `window.storage`, falls back to
   `localStorage`, falls back to an in-memory object; its `load`/`save`/
   `clear` all take an explicit key (not baked in), since the app now
   reads/writes more than one. The current schema is `cricket.lk.v2`,
   holding the whole app: `{ match, snapshots, view, players, teams,
   matchPresets, tournamentPresets, tournaments, matchHistory,
   activeTournamentId }`. A `cricket.lk.v1` save (the old `{ match,
   snapshots }` shape) is migrated in place on load — see "Storage
   schema & migration" below.
4. **`CLOUD`** — the Supabase client and auth session, added on top of
   the originally 100%-local app (see "Cloud accounts & Supabase" below).
   Everything here is additive and optional: with `SUPABASE_URL`/
   `SUPABASE_ANON_KEY` left blank, `supabaseClient` stays `null`,
   `initAuth()` returns immediately without any network request, and
   local guest scoring is completely unaffected.
5. **`UI`** — render functions per screen (home, teams, presets, match
   setup, tournament setup/dashboard, stats, sign-in/sign-up/account,
   live, opening/new-batsman/new-bowler/wicket modals, innings break,
   result), one `render()` that picks the screen (from `match.status`
   when a match is in progress, otherwise from `state.view`) and layers
   a modal on top when needed, and four delegated listeners (`click`
   via `data-action`, `submit` via form `id`, `change` for the
   tournament team-checkbox list and photo pickers, `input` for the club
   add-player sheet's platform suggestions) attached once at boot.

## The engine's state model (read this before touching `recordBall`)

An innings is one plain object (`createInnings`) with `striker`,
`nonStriker`, `bowler` as **name-or-null slots**, not fixed identities.
`recordBall` mutates it directly — there's no undo logic inside the
engine; undo is handled entirely by the UI layer snapshotting the whole
`match` object (`pushSnapshot`) before every mutating action and
restoring it (`handleUndo`). Don't build inverse-of-`recordBall` logic;
extend the snapshot approach instead if you add new mutating actions.

**A null slot is how the UI knows what to ask for next** — this is the
one thing this file most needs you to preserve:
- `inn.striker === null` or `inn.nonStriker === null` → new-batsman
  modal, targeting whichever slot is null.
- `inn.bowler === null` → new-bowler modal.
- Either sheet can be closed with **Pick later** (or the back button) so the
  scorer can use the menu, match options or scorecard meanwhile:
  `ui.pickDismissed` holds `pendingPickKey(match)` (innings/balls/wickets/retirements/
  slot), so the sheet stays closed only for *that* pause, and the live
  screen shows a `+ Pick batsman/bowler` chip (`reopen-pick`) in the empty
  slot. Any run/extra/Wicket tap calls `reopenPick()` first and records
  nothing — scoring still can't happen with a null slot.
- `render()` checks these in that order every render; it does not use a
  separate "waiting for input" status. If you add a new kind of pause,
  follow the same pattern (a null field the render function notices)
  rather than adding UI-only status strings — the two are easy to let
  drift out of sync.

**The end-of-over strike swap composes with the mid-ball odd-runs swap
by both being unconditional `swapStrike()` calls, in sequence** — this
is also why a wicket that falls on the 6th ball of an over "just
works": nulling `inn.striker` and then running the end-of-over
`swapStrike()` correctly moves the vacant slot to the non-striker's end
for the new over (the not-out batsman takes strike, the incoming
batsman will occupy the other end) with no special-casing. If you touch
either swap, keep them as two independent, unconditional operations —
merging them into one conditional swap will get the vacant-slot case
wrong. The mid-ball swap is for an odd number of runs *run* (`rotate`):
off the bat, byes/leg byes, a no-ball's runs, and the runs taken off a
wide too (`Wd+1` crossed; a wide that went for four didn't). Matches
scored before wides rotated still replay right: "who faced each ball is
pinned" (see the action log) puts the batters back for the next ball.

**Run-outs set both ends directly** rather than computing which end the
batsmen ended up at from the parity of runs run. The wicket sheet asks
"who's out — striker or non-striker" (`event.endComingIn`, `ui.runoutEnd`)
and, separately, "run out at which end — keeper's or bowler's"
(`event.outEnd`, `ui.runoutAt`; defaults to the out batter's own end).
`recordBall` nulls the `outEnd` slot (the new batter comes in there) and
puts the survivor in the other slot; runs completed don't rotate strike on
a run-out. The end-of-over `swapStrike()` still runs afterwards as usual.
Reset `ui.runoutAt` wherever `runoutEnd` is reset. It does not model
batsmen crossing. This is a
deliberate simplification (see README's "Known simplifications"), not
a bug — don't "fix" it by adding crossing math (it would also have to
cover run-outs off wides/no-balls, below).

**A wicket can fall on a wide or a no-ball** (`event.extra: "wide"|"noball"`
on a wicket event). `wicketTypesFor(freeHit, extra)` (ENGINE, tested) is the
one list of what's allowed — off a wide: stumped, hit wicket, run out; off a
no-ball or on a free hit: run out only — and both the live wicket sheet and
the edit sheet read it. Such a ball isn't legal: the base extra plus runs
completed go to wides (a wide isn't a ball faced) or, for a no-ball, the base
to no-balls and the runs run to the batter (like any no-ball). All of it is
charged to the bowler; a stumping/hit wicket off a wide is the bowler's
wicket, and a no-ball still sets the free hit. The chip is `Wd+W`, `Wd+1+Ro`,
`Nb+Ro`… (starts with Wd/Nb, so every "is it legal?" display check still
works); the over event carries `extra` and `off` (runs run) for the
commentary. UI: the Wide/No ball runs sheet has an "Out on this wide?" button
→ `ui.wicketExtra` + the wicket sheet; closing it goes back to the runs sheet
(`ui.pendingExtra` stays). `resetWicketUi()` resets every wicket-sheet field
— use it instead of resetting `runoutEnd` etc. by hand.

**Retired hurt / retired not out** (`retireBatter(inn, end, reason)`, ENGINE,
tested; `reason` `"hurt"`|`"notout"`, `RETIRE_REASONS`): between balls, a
batter at the crease leaves without being out. It's a logged action
(`{t:"retire", name, reason}`), not a ball and not a wicket: their slot goes
null (so the new-batsman sheet opens, like after a wicket),
`stats.retired` = the reason and `howOut` = "retired hurt"/"retired not out",
`out` stays false — so every stat, MVP point and highest score counts them
**not out** with no special-casing (`batterStatusText(s)` is the scorecard
text). They come back through `sendInBatter` (`resumeRetiredBatter` clears
the flags; their runs/balls just carry on, `batting.order` isn't touched).
`inn.retirements` lists every retirement and return **in order** (`type:
"retire"|"back"`, the batter's and team's score, and `at` =
`inningsEventCount(inn)`, the balls recorded by then) — the commentary rows,
`partnershipBase(inn)` (the live board's partnership: the later of the last
wicket and the last retirement/return), the scorecard's "Retired:" line and
`rebuildInningsFromScorecard` (which puts them back between the right balls)
read it. Law 25.4: a retired batter resumes only at a wicket or another
retirement, so `retiredBatters(inn, true)` leaves out the one whose own
retirement left the gap (`freshRetirement`); `pickCandidates("batter")` leaves
out every retired batter (they get their own "Retired · can bat again" rows).
In `replayInnings` a retire whose batter isn't at the crease any more (an edit
got them out first) is dropped with a "Check it." note, and a "bat" entry that
was a retired batter's return is skipped when it can't apply (`staleReturn`).
Catch-up has a "Retired hurt" status (a batter retired, or still retired, at
the catch-up; one given an end is back in). UI (`sheets.js`): `ui.retire = {
end, reason }`, `renderRetireModal`, opened from the wicket sheet's "Retired
hurt?" (menu state, not off an extra) and ⋯ Match options; checked in
`render()` before the pick sheets, so it works while one waits. No "no names"
matches (`retireAllowed`). With everyone else batted
(`playersPerSide`) the new-batsman sheet shows End innings. Retired *out*
(a wicket) isn't offered.

**Wicket events carry an optional `fielder` name**, used for
`wicketType: 'caught'`, `'runout'` and `'stumped'` (the keeper) only
(`WICKET_FIELDER_TYPES`). It changes the persisted `howOut` text
(`c NAME b BOWLER` / `run out (NAME)` / `st NAME b BOWLER`) and credits
`inn.fielding.stats[NAME]` (`{ catches, runouts, stumpings }`, mirroring
`ensureBowler`'s `{order, stats}` shape via `ensureFielder`) — that's the
only thing feeding catches/run-outs/stumpings into `calcPlayerPoints`.
Fielding lines from before stumpings were counted have no `stumpings`:
read it as `f.stumpings || 0` (`inningsScorecardKey` does, so old matches
still rebuild). Whether a fielder is
*required* is a match-level flag (`match.requireFielderOnCatch` /
`requireFielderOnRunout`, sourced from whichever preset the match was
started from) enforced by the UI form, not the engine — `recordBall`
accepts a caught/run-out with no `fielder` regardless.

**Byes and leg-byes count as a legal ball and add to the team total,
but never to the bowler's runs conceded.** Wides, no-balls, and runs
scored during a run-out *do* count against the bowler. This split is
easy to get backwards; `recordBall`'s `if (event.kind !== "bye" &&
event.kind !== "legbye")` guard is the one place it's enforced.

**A no-ball sets `inn.freeHit = true`; any legal ball clears it,
regardless of outcome.** A wide neither sets nor clears it (it's not a
legal delivery, so the free hit obligation just carries over to the
next ball). The UI reads `inn.freeHit` to hide every dismissal type
except run-out in the wicket modal — don't add a separate free-hit flag
in the UI layer, it'll drift from this one.

**Both `inn.currentOverEvents` entries and `inn.fallOfWickets` entries
carry a raw number (or name) alongside their display string**: each
`currentOverEvents` push includes `runs` (that ball's `ballRuns`, bat +
extras, whatever it was worth), and each `fallOfWickets` push includes
`balls` (`inn.legalBalls` at the moment of the wicket) and `batsman`
(the name of whoever was actually given out — `outName`, a local set in
both branches of `recordBall`'s wicket handling *before* the slot gets
nulled, since the null slot only says which end is vacant, not who was
there). None of these are used by `display`/`over`/`howOut` (the
pre-existing display strings) — they exist so the live-scoring screen
can compute an over's run total and the current partnership's
runs/balls (`inn.runs`/`inn.legalBalls` minus the last `fallOfWickets`
entry's `score`/`balls`, or minus zero if none have fallen yet) without
re-parsing a display string, and so the new-batsman modal's dismissal
banner (`c NAME b BOWLER · runs (balls)`) can look up
`inn.batting.stats[fallOfWickets.at(-1).batsman]` directly instead of
guessing from batting order. If you add a new event kind, give it a
`runs` value too, even if it's 0 — don't leave it `undefined`, since the
over-total is a plain sum.

**Innings-completion priority is target → all-out → overs-complete**
(`checkInningsComplete`), checked in that order after every ball. This
matters for the rare case where a boundary that reaches the target and
an over/innings boundary happen on the same ball — reaching the target
always wins and ends the match immediately, even mid-over.

## The action log & editing an earlier ball

Every change to an innings goes through a logging engine function, so it can
be replayed: `openInnings` (openers), `recordBall` (each ball, given a `seq`
id that its over event also carries), `sendInBatter` (fills whichever slot
`pendingBatsmanSlot` says), `setBowler`, `batAlone` (last man stands, a short side), `declareAllOut` (a short side, the last man out), `swapStrikeByHand` (the live board's
⇅ Swap / Match options → Swap strike) and `endInnings`. They append to
`inn.log` via `logAction`, which on its first call stores `inn.logBase` (the
innings before that action: a fresh innings, or wherever an older match left
it). **Don't set `inn.striker`/`bowler` or call `ensureBatsman` directly for
a match in progress** — an unlogged change is lost the next time a ball is
edited. `fillAnonymousSlots` uses the same functions. A score typed in part
way is a logged step too (`{t:"score"}` from `setScoreStep`, `{t:"catchup",
data}` from `catchUpStep`), so the balls before it stay editable — see "A
score typed in part way" below.
The archive and the cloud copy leave the logs out (`archivedCopy`): they're
kept apart in the match log store (`keepMatchLogs`, see "Editing a finished
match from history" below), and only `state.match` is edited — a finished
match is brought back into it to be edited. Undo still uses snapshots — the
log isn't undo.

`replayMatch(match, changes, supply)` (ENGINE, tested) takes one change or a
list, all in one innings: `{ inn, seq, ev }` replaces ball `seq`, `ev: null`
removes it, `{ inn, seq, ev, insert: "before"|"after" }` adds a new ball next
to it (`applyBallChanges`; new ids follow `ballSeqMax`, returned as `added`;
an added ball the innings never reaches is an `error`). It returns a new
match (never touches the input) rebuilt by `replayInnings`:
- **Batters/bowlers are queues, in the order entered.** Before a ball, empty
  slots are filled from what was entered so far, else the next later entry
  is pulled forward, else `supply` (names the UI asked for), else it returns
  `{ need: { kind: "batter"|"bowler", label, out|last } }`. So an added wicket
  brings the next batter in earlier; a removed one leaves that batter queued
  for the next wicket (or, at the end, "no longer comes in", in `notes`).
- **Who faced each ball is pinned**: when the same two batters are at the
  crease the other way round from the logged ball, they're put back. Changing
  a 1 to a 2 doesn't flip who faced every later ball.
- **Over boundaries come from legal balls** (the engine has no other notion
  of an over), so a legal ⇄ wide/no-ball change, or a legal ball added or
  taken out, shifts every later ball; a `bowl` entry waits for the over to
  finish, or is pulled forward. So a full over can't take another ball (one
  added after its last ball is the next over's first), and removing a ball
  pulls the next one into that over. `ballShiftNotes` puts it in the scorer's
  terms ("From ball 0.4 on, every later over moves (0.4 is now 0.3)", "1 ball
  now counts in another bowler's over"), comparing `inningsBalls` (every
  ball's label/bowler/score, which `ballContext` also reads) before and after.
- The innings may end earlier (later balls dropped) or no longer be over
  (back to live; with a chase already started that's an `error`). A first-
  innings change moves the target and replays the chase. The status is
  worked out again (`live`/`innings_break`/`complete` + `matchResult`).

UI (`js/ui/match/edit-ball.js`): ball by ball's chips are `edit-ball` buttons
when `ballEditAllowed(match)` (`state.match`, not result only, not away;
a forfeited match too, see "Editing a forfeited match") — from the live scorecard sheet (⋯ → Edit an earlier ball, or the
innings break's "Full scorecard · fix a ball"; `ui.liveScorecard` now holds the
status it was opened in, so an innings ending still closes it) or Result's
full scorecard. `ui.ballEdit` is an overlay sheet (back closes it); the
fielder lives in the draft, not just the input, since a submitted form isn't
restored. Saving → `replayMatch` → (ask for a `need` name, retry) → the shared
confirmation with old/new chip, score and notes → `applyBallEdit` (snapshot
first). A finished match must stay finished; its `matchHistory` entry is
replaced in place (same id, `completedAt`) and re-synced — `coalesceOp` now
replaces a queued `match` op with the newer copy instead of dropping it.

**The edit sheet previews the change** (`renderBallEditContext`): the over as
recorded (this ball ringed), "with this change", and before this ball / this
ball / after this ball / innings total old → new (+ result). It reruns
`replayMatch` on a copy every render (`ballEditPreview`, the draft built by
`ballEditToEvent(…, preview)` which skips the fielder checks); scores come
from `ballContext(inn, seq)` (ENGINE, tested). **"?" means "can't be worked
out yet"**: when the replay needs a name, `replayMatch` returns `partial`
(the match as far as it got) and `left` (logged balls still to come), the
preview shows those balls and the total as `?` chips (`.chip.unknown`), and
`ballEditSet` raises the "who came in / who bowled" question at once instead
of waiting for Save. Replay notes that ask the scorer to "Check it" (a
dismissal now on a free hit) are flagged with a `?` too. Ball by ball puts
each ball's number (`4.3`) under its chip.

**Adding and removing balls.** The edit sheet has three modes (`ui.ballEdit.mode`):
`edit`, `add` ("+ Ball before / after", or ball by ball's dashed `+` —
`add-ball`, shown only on an over left short that isn't being bowled: an
innings ended by hand mid-over) and `remove`. Removing a legal ball (not the
last one bowled) raises a "?" — *Was a ball missed instead?* — with
`ui.ballEdit.fill`: just remove it, or add the missing ball at the end of
that over / of the innings (`ballEditFillAnchor`) **in the same change**, so
the overs and bowlers line up again. That's the only way to fix a ball in a
finished match or under a started chase, where a removal on its own would
leave an innings short (`removalChoices().blocked`; "Just remove it" is then
disabled and the over is picked). The form for an added ball reads who was
where from a replay with a dot ball in its place (`ballEditSubject`).

**Who faced it, who bowled it.** In edit mode (not "no names") the sheet also
asks **Who faced it?** (the two batters the log has at the crease: "As
recorded" / "Other end", `d.faced`) and **Over N bowled by** (the over's
bowler, this innings' other bowlers `overBowlerError` allows, or **Someone
else** → a search-select, `d.bowlerOther`/`bowlerTyped`). `ballEditPlayers`
turns them into the change's `swapEnds: true` / `bowler: name`, which
`replayMatch` applies to the log before the ball change (`applyPickChanges`,
ENGINE, tested), so they combine with a new run value in one replay:
- **`swapEnds`** is for batters at the wrong ends (the one who should have
  faced the new over was at the other end). The app kept them where the laws
  put them, so from that ball on everything it recorded for one — balls, a
  wicket, a retirement, a return — was the other's: `swapEndsInLog` swaps the
  two names in every later log entry, and "who faced each ball is pinned"
  then puts the right one on strike. `swapEndsSpan` stops it at a hand swap
  (⇅) while those two are still in together (the scorer put it right there)
  or at a score step (typed from the game itself). It works on names, not
  ends: don't turn it into a strike swap, which the pin would just undo.
- **`bowler`** moves that one over (`ballSpell`: its `bowlerSpells` entry) with
  `renameBowlerSpells`, the log rewrite Change a player's bowler path uses too
  (`replacePick`; `bowlerOversError` is its shared check: side, two overs in a
  row; `overBowlerLocked`: a bowler from `logBase` or a catch-up isn't
  changeable). `ballShiftNotes` leaves those balls out of "now count in
  another bowler's over" (`rebowled`).
The preview and review list each batter's / bowler's line before → after
(`playerChangeLines`) when either is changed, and the notes say how far the
swap went. A typed bowler is registered on save (`registerMatchPlayer`).

**Reopening an innings & Undo after it ends.** An innings ended by hand
(`completeReason: "closed"` — End innings, the pick sheets' button, finish
match, a score set by hand) or all out by hand (`declareAllOut`, its
`maxWickets` put back) can be taken back: `reopenInnings(match, idx)`
(ENGINE, tested; `reopenInningsError` says why not — an innings that was all
out / out of overs / reached the target needs a ball edited) drops the log's
`end` / `allout`, sets it live again from where it stopped and **clears any later
innings** (the chase was played against a total that isn't final). Offered as
`reopen-innings` (`askReopenInnings`, snapshotted) in ⋯ Match options, on the
innings break and on Result (`renderGoBackRow`, which also shows Undo —
`undoLabel`: last ball / forfeit / last change / "Put the forfeit back" —
when the newest innings can't be reopened, or after a forfeit taken back). **The archive follows a match that stops being finished**:
reopen or Undo off a finished match sets `match.reopenedFrom` (its archive id)
instead of `archivedId`; the entry keeps the old result meanwhile, and when the
match finishes again `maybeArchiveCompletedMatch` replaces that entry in place
(`replaceArchivedMatch`: same id and `completedAt`, re-synced) instead of
adding a second one. Undo back to a finished version writes that version into
the entry (`keepArchiveInStep`). Cancelling a reopened match leaves the old
result in history (its cancel sheet says so). `reopenedFrom` is in
`MATCH_CARRY_FIELDS`.

**Editing a finished match from history.** The completed-match sheet has
**✎ Edit match** for a match archived on this device (not result-only, a
forfeited one included; `historyEditBlocked` — with another match on screen it says to
finish that first). `openMatchFromHistory(id)` puts it back as `state.match`
(`archivedId` = its id, `editingFromHistory: true`) on its Result screen with
ball by ball open, logs restored by `matchWithLogs`, so every tool above works
on it and each change replaces its archive entry in place (and re-syncs a club
match). Result then says it's editing history, shows no confetti, and its exit
reads **Done** (`leaveMatch`; back works too). The logs live in their own
storage key, `cricket.lk.matchlogs.v1` (`matchLogStore`, state.js), written by
`archiveMatch`/`replaceArchivedMatch`: they double a match's size and `state`
is saved on every ball, so they're not in the archive, and only the newest
`MATCH_LOGS_KEEP` (30) matches keep theirs. An innings without a kept log is
**rebuilt from its scorecard** (`rebuildInningsFromScorecard`, ENGINE, tested):
it's scored again through the logging functions from the over events —
openers/incoming batters from `batting.order`, each over's bowler, a hand swap
where the recorded striker differs, a run-out's end picked so the next ball's
striker is right — and used only if `inningsScorecardKey` (score, extras, every
player's line, fall of wickets, every ball) matches exactly. **Compare stored
match data by value, never as raw JSON**: Postgres jsonb keeps object keys in
its own order, so a cloud copy's `extras` etc. come back reordered — the key
lists extras as an array, and the cloud check below uses `canonicalJson`. Balls from app
versions whose over events don't say who faced (`kind`/`batter`) can't be
rebuilt, nor can an innings with a catch-up/by-hand gap: those can still be
reopened or have their final score set, and ball by ball says why. **A club
match is checked against its cloud copy first** (`takeNewerCloudCopy`, only
online and when this device has no `match` upload of its own queued for it):
if the cloud's scorecard differs (`canonicalJson`; names fixed there, say), it replaces the
local copy and the kept log is dropped, so an edit can't sync the old version
back over the fix. A club match scored on another device isn't in this
device's archive, so it isn't editable here.

**Set the final score by hand** (⋯ Match options, or "Set the final score
instead" on Ball by ball; `ui.scoreSet`, `renderScoreSetModal`, same file)
is for a scorer who'd rather type the totals than fix balls: runs, wickets,
overs per innings, including a chase not started yet. `setScoresByHand(match,
scores)` (ENGINE, tested; checked by `scoreByHandError`) works on a copy: a
finished innings counts only if changed; an innings in progress ends at what
was entered (with "carry on scoring" ticked it's left alone — a new score
mid-innings is Catch up's job). The same score just ends it (logged `end`,
balls stay editable). A different one keeps the balls already scored and
logs a `setScoreStep`: a gap with `gap.byHand` ("Score set by hand", may go
*down*), `fallOfWickets` trimmed to the new wicket count, the crease and
bowler emptied, and `match.caughtUp` set (like a catch-up: players keep what
they were credited with, the runs set by hand go to nobody). The chase's target
follows the first innings; a chase left alone is replayed against it (and a
finished match that would no longer be finished is refused). It's applied
through `applyBallEdit`, so it snapshots, archives or replaces the archive the
same way.

**A score typed in part way** (set by hand, or caught up) **keeps the balls
before it editable.** Both are steps in the log, and the score typed in is
the scorer's word for where the innings stood: `replayInnings` replays the
balls before it (with the innings' `target`/`oversLimit` lifted until the
last step, so an edited ball can't end it early there; balls after an all-out
are still dropped), then the step takes the innings to that score again, and
its gap is whatever those balls don't cover. So fixing or adding balls before
it shrinks the gap (`gapShortText`: "6 runs and 1 ball short", or "… over"),
and once they add up the step leaves no gap at all (`setScoreStep` checks the
totals, `catchUpStep` every figure via `inningsFiguresKey`; it then only puts
the batters/bowler where it says). `markCaughtUp` keeps `match.caughtUp` in
step with whether any gap is left; `scoreGapNotes` tells the edit sheet and
its review what a change did to the gap. The rest of what a step does:
- `ahead()` (pulling a later batter/bowler forward) never crosses a step, and
  batters still queued at a step are dropped ("no longer comes in"), since
  the step says who's in. After a by-hand step the slots are empty and the
  `bat`/`bowl` entries after it (from a reopen) fill them, even with a batter
  who was in before. A catch-up batter it has at the crease who is out by
  then is an error; one it has out who is out ball by ball isn't out twice.
- A by-hand step set again with no ball in between moves the same gap
  (merged), and set back to what the balls say removes it.
- `applyCatchUp` logs `data.finished` as a separate `end`, so reopening works.
- An archived innings whose score was set by hand after its last ball (no
  log) is rebuilt with the step (`rebuildInningsFromScorecard`); a catch-up,
  or balls after a typed-in score, can't be rebuilt. Matches set by hand or
  caught up by an older app version have the gap in `logBase`, so their
  balls before it stay locked (ball by ball says so: `lockedGap`).
- Ball by ball's gap row says how far the balls before it are from it and
  offers "+ Add a missed ball before it" (`add-ball` after its last ball).

## Playing conditions are per-match config, not hardcoded

`inn.ballsPerOver` (default 6) replaces every hardcoded `6`/`% 6` that
used to be scattered through `oversDisplay`, `requiredRunRate`,
`checkInningsComplete`, and the over-completion check in `recordBall` —
if you're adding a new place that needs "balls in an over," read
`inn.ballsPerOver`, never write a literal `6`. Similarly
`inn.wideBaseRuns`/`noBallBaseRuns` (default 1 each) are what a wide/
no-ball is *worth*, replacing the old hardcoded `1 +`. Whether wides/
no-balls are offered at all (`match.wideEnabled`/`noBallEnabled`) is
UI-only — the live screen just doesn't render that extra-pad button;
`recordBall` has no opinion on it. `inn.freeHitOnNoBall` (default true)
gates whether a no-ball actually sets `inn.freeHit` — unlike the
enabled/disabled toggles above, this one *is* enforced in the engine
(`recordBall`'s `if (event.kind === "noball" && inn.freeHitOnNoBall)`),
since it changes real dismissal-eligibility logic the wicket modal
reads, not just which buttons are shown. All of this is set once, at
`createMatch`, from whatever **match preset** was picked (or hand-typed
on the match-setup screen) and never changes mid-match.

**Optional limits & last man stands.** `oversLimit` and `playersPerSide`
may be `null` ("no limit" — a blank field in the preset/match-setup forms,
parsed by `parseOptionalLimit`, re-filled by `limitInputValue`). A null
`playersPerSide` gives `inn.maxWickets = null` (can't be bowled out); a
null `oversLimit` means no overs cap, so the live screen shows an "End
innings" link (asks first via `askConfirm`, see "Confirmations" below) that calls `endInnings()`
(`completeReason: "closed"`). The same button (`renderEndInningsButton`,
gated by `canEndInningsByHand(inn)` — no overs limit *or* no players limit)
also sits in the new-batsman and new-bowler sheets' sticky button bar, which
otherwise block everything until a name is entered; in the 2nd innings it
reads "Finish match" there and `afterBall` produces the result as usual.
**Any** match (limits or not, guest or club) can also be closed early from
⋯ Match options → End innings (rain, time, a declaration), and reopened again
(`reopenInnings`, see "The action log"): `handleEndInnings` only refuses a completed innings; `canEndInningsByHand` just decides whether
the on-screen buttons show. Never compare against these directly — use
`isAllOut(inn)` / check `oversLimit != null` (`x >= null` is `true` in JS).
`lastManStands` (preset + match flag, copied onto each innings) makes
`maxWickets = playersPerSide` (with no players limit it's still kept: `maxWickets`
stays null, so the side can't be bowled out until the scorer taps Bat alone,
below); one wicket short of that, `battingAlone(inn)`
is true, `pendingBatsmanSlot` asks for nobody, and the end of `recordBall`
puts the lone batter back in `striker` with `nonStriker = null` — this runs
*after* both unconditional swaps, it doesn't replace them. The run-out end
picker hides the non-striker tile when that slot is empty, and the live
board's non-striker row is left blank (`.matchup-row.empty`: hidden, keeps its
height; no "Batting alone" text, on request). **A short side**
(fewer players than the preset says, e.g. uneven teams on a club day) can go
alone earlier: `batAlone(inn)` (ENGINE, tested; `canBatAlone`: last man
stands, one batter at the crease, a slot waiting) is a logged `{t:"alone"}`
that sets this innings' `maxWickets` to wickets + 1, so `battingAlone` holds,
the survivor takes strike and the next wicket is all out (the wickets margin
in `matchResult` follows). The new-batsman sheet offers it as **X bats alone**
(sub-line "No one else to bat"; keep it that short): a ghost button under the list, or first and
primary once nobody is left to pick (`noneLeft`: the side had a list — its
squad, else the club roster / guest players, not a lend-only list — and
everyone on it has batted). Not in the sheet's button bar (asked for: no
four-button bar). `replayInnings` replays it, and pulls it forward (like a
`bat` entry) when an edit makes a wicket fall earlier and no batter was
entered to come in (not in a "no names" match, whose batters are made up as
needed: there it stays put); `logBase` keeps the preset's `maxWickets`.
**A stand-in partner put right**: a scorer who sent in a placeholder ("Bat ?1",
or a "no names" match's "Batter N") instead and swapped the strike by hand can
take it back with `batAloneInstead(match, name)` (ENGINE, tested;
`batAloneInsteadError`: the innings being scored, last man stands, a
placeholder at the crease whose `bat` is followed only by balls, swaps and
bowlers): that `bat` becomes an `alone` and the innings is replayed, so the
swaps no-op and any ball the stand-in "faced" is the survivor's. Offered
(`askBatAloneInstead`, name-later.js; confirmed, through `applyBallEdit`) as
"Nobody · X bats alone" on Who was it?, a ⋯ Match options row
(`batAloneInsteadName`) and, in a "no names" match, the new batter's name on
the board (`playerNameHtml`). `scoreByHandError` reads each innings' own
`maxWickets`. **Without last man stands, the last man out ends it**:
`declareAllOut(inn)` (ENGINE, tested; `canDeclareAllOut`: no last man stands,
a wicket down, a batter slot waiting) is a logged `{t:"allout"}` that sets
`maxWickets` to the wickets so far (the old value kept in `inn.allOutByHand`)
and ends the innings `completeReason: "allout"`, so the scorecard, result,
NRR's full quota and records treat it as any all out. The new-batsman sheet
offers it as **All out** ("No one else to bat") in the same place as the bat
alone button (`handleAllOut`, sheets.js: asks first, with the target or the
result, then `afterBall`); on top, it replaces the End innings that sheet
used to show once nobody was left. `replayInnings` replays it and pulls it forward
like an `alone` (`stepAhead`); an edit that leaves two batters in drops it
with a "Check it." note. It can be reopened (below) and is rebuilt from the
scorecard (`rebuildInningsFromScorecard` reads `allOutByHand`). `matchResult`
omits the wickets margin with no players limit and "overs left" with no
overs limit.

## Storage schema & migration

Schema version is `cricket.lk.v2` (see `STORAGE` above for the shape).
`DB.load`/`save`/`clear` take an explicit key now — don't reintroduce a
baked-in key, the app reads both the current key and the legacy
`cricket.lk.v1` key (only to migrate it once, in `migrateLegacy()`).
When you add a new top-level field to `state`, add it to `defaultState()`
— `load()` does `Object.assign(defaultState(), data)`, so an old save
missing the new field silently gets the default rather than `undefined`.
Don't extend that merge to *deep*-merge nested collections like
`matchPresets`/`tournamentPresets` — those are seeded from
`DEFAULT_MATCH_PRESETS`/`DEFAULT_TOURNAMENT_PRESETS` only on first run
(fresh install or legacy migration); merging defaults back in on every
load would resurrect a preset the user deliberately deleted.

## Teams, players & presets

Players are a flat, global, name-deduplicated table (`state.players`,
case-insensitive match via `findOrCreatePlayer`) — this is what backs
the `#players-datalist` autocomplete on every name field (striker,
non-striker, bowler, new-batsman, new-bowler, fielder). Teams
(`state.teams`) just hold a `playerIds` list; moving a player between
teams (`movePlayerToTeam`) only changes that list, it doesn't touch
`matchHistory`, so past archived matches keep whatever team a player
played for at the time — don't try to make history "follow" a roster
change. A standalone match's `teamA`/`teamB` are still plain display
strings (unchanged from before this feature), only *tournament*
matches resolve real team IDs to names at creation time
(`handleTournamentStartMatchSubmit`) — this is why match setup can
still be a 10-second "type two names and go" flow even with teams
existing as a feature.

Match presets and tournament presets are separate, layered concerns:
a **match preset** is playing conditions (`ballsPerOver`, `oversLimit`,
`playersPerSide`, wide/no-ball config, fielder-required flags) plus one
display choice, `freshBowlersFirst` (the new-bowler sheet lists players yet
to bowl before those who have; stored on the match by `createMatch`, kept by
`restartMatch` and a super over, ticked in match setup's "New bowler"
fieldset; club presets are jsonb, so no migration); a
**tournament preset** just points at one match preset and adds
points-table config (`pointsForWin/Tie/Loss`, `useNRR`). A tournament's
matches all inherit its preset's match preset — there's no per-match
override once a tournament exists.

## A player can't be on both teams in one match

A match stores no rosters (names are typed freely), so a name's side is
*inferred* by `playerTeamInMatch(match, name)` from where it has already
been used: batters belong to that innings' batting team, bowlers and
fielders to its bowling team (case-insensitive). `playerSideConflict(match,
name, teamKey)` turns that into an error string, and every place a name is
entered calls it before recording anything: openers and the first bowler
(`handleOpeningSubmit`, which also rejects one name typed as both batter
and bowler in the same form), `handleNewBatsmanSubmit`,
`handleNewBowlerSubmit`, and the catch/run-out taker in
`handleWicketFielderSubmit` (checked against the *bowling* team). Both
helpers live in ENGINE and are covered in `test.js`. If you add another
place a name can be typed, run it through `playerSideConflict` too — and
note the quick-pick bowler rows (`confirmNewBowler`) skip it only because
they list this innings' own bowlers by construction.

Not covered: the saved Teams screen (`state.teams[x].playerIds`) still
lets one player sit on two saved teams, and `#players-datalist` still
suggests everyone regardless of side — the check fires on submit, not while
typing.

## Player ids: who a scorecard name is

**A player is their id; a name is only a label inside one match.** Inside a
match the engine still keys everything by name (innings stats, the log,
scorecards, howOut text) — a label is unique within its match
(`playerSideConflict`), so nothing there changed. What's new is
`match.playerIds`: `{ [label]: id }` — a club roster / platform player's uuid,
this device's guest-list id (`state.players`), or `"guest:<name>"` for a
club tournament's visitors (`guestPlayerKey`). It's filled by
`registerMatchPlayer` (state.js), the one function every name entered in a
match goes through: guest → `findOrCreatePlayer(name).id`; club → the roster
entry's id, or the id `addPlayerToClub` / `addGlobalPlayer` (a friendly's
visitors; `global.add` now returns ensure_global_player's uuid) hands back —
a `tmp:` id while queued offline, swapped everywhere by `remapTempId`
(which now also rewrites `state.match`, the snapshots and `matchHistory`).
`withoutTempIds` keeps a temp id out of the cloud (the `match` op strips it at
upload time, not when queued, so a swap can still fill it in). `playerIds` is in
`MATCH_CARRY_FIELDS` and copied into a super over.

**Every figure across matches groups by `playerKey(match, label, resolve)`**
(ENGINE): the stored id, else `resolve` (UI: `playerIdLookup` in
`js/ui/player-ids.js` — a guest match's name is the one guest player with that
name on this phone; a club match's the one roster player of that club loaded or
cached here; a tournament visitor's `guest:` key), else `nameKey(label)`
(`"name:<lowercase>"`), so a match from before ids still counts, by name,
exactly as it did. `aggregatePlayerStats(matches, preset, { keyOf, nameOf,
link })` returns totals with `key`, `names` (every label folded in) and `name`
(`nameOf(key)` — `playerNameForId`, the current name — else the latest
label). **Old and new add up**: `linkedKeyOf(matches, keyOf)` joins an
unlinked label to the one id that label's name is linked to in the same set
of matches; with two ids sharing the name it stays on its own `name:` line (it
can't be known which it was) — so two Kasun Pereras never add up, and a
player's old matches join their new ones. **One player** (a profile, a player's
sheet, My stats) is `playerWho(id, names, keyOf)` (UI: `statsWho`):
`playerTestFor` counts labels linked to that id, and unlinked ones by name (the
name + aliases) unless another id in those matches has the name.
`playerCareer` / `playerMatchLines` take it (or, as before, a name or names);
`playerRanks` takes a key or a test on a total; `computeRecords` and
`tournamentSummary` take `{ keyOf, nameOf }`. Every UI call passes
`statsOpts()`. A match with two of a player's names counts once now (it used to
count twice). Leaderboard rows carry `data-key`; `openPlayerStats(key)`;
"You" is `isMyTotal` (the claimed id, or a `name:` line with one of their
names). `test.js` proves the regrouping: with no ids every figure is what it
was, and with ids each total is exactly the sum of the per-name figures
counted into it.

**Two people, one name (supabase/025, run by hand after a fresh backup).**
`add_player_to_club` / `ensure_global_player` take `_new: true` (a second
player with a taken name; without it, the old reuse, so older app versions are
unchanged); `find_players_named(name, club)` lists who a name could be (public
columns, the club that first added them, `on_roster` for your club, a former
name); `link_match_player_ids(apply)` writes `data.playerIds` into every cloud
match for names that can be only one player (the club's roster, then the
platform; aliases; tournament visitors `guest:<name>`) and reports the rest
(dry run first); a trigger (`matches_link_player_ids`) does the same on every
upload, never changes an id a match has, and drops `tmp:` ids; `player_matches`
finds by id, plus old matches by name only when no other player has that name;
`rename_player` allows a name another player has unless they share a club;
`merge_player_rows` (011's, redefined) moves the merged-away profile's id in
every match to the survivor, and an id of a player that no longer exists is
dropped by the trigger/linker (`_valid_player_ref`) and linked again by name;
`admin_unlinked_match_names()` / `admin_link_match_player(match, name, id,
reason)` (platform admins: the portal's **Unlinked names**, logged). Verified
in PGlite on 001–024 + old data (39 checks, permissions included).

**"Which Kasun Perera?"** (`askIsThisHim`, player-ids.js: the shared
confirmation with each candidate as a choice — what tells them apart: the club
that added them / "Already in KICC" / their team on this phone, city, a former
name — plus **Someone new**). Asked by the club add-player sheet
(`findPlayersNamed` → existing: `addExistingPlayerToClub`; new:
`addPlayerToClub(…, { someoneNew })`, which `coalesceOp` never folds into
another add of the name), by `confirmUnlisted` in a club match for a typed name
the side's list doesn't have but the platform does (the answer goes to
`registerMatchPlayer(name, team, pick)`: the picked id is recorded and, for the
club's side, joins the roster), and by the guest Players screen / team add for
a name already on this phone's list (`guestPlayersNamed`, `createGuestPlayer`).
Offline or before 025 nothing is asked (as before). `confirmUnlisted` only
waits when a lookup happens; otherwise it asks at once, as it always did.

**A label per player in a match.** When a list holds two players of one name
(a roster, this phone's players, two squads), the later ones are
`"Name (2)"`… in that match (`labelledPlayers`): `suggestionPlayerNames`,
`currentRoster` (so `rosterEntryFor`, nicknames and `resolveTypedName` follow
labels) and `squadsWithIds` (match setup / guest tournament matches: squads by
label, `playerIds` for each, guests by label) — and `registerMatchPlayer` finds
the player behind a label (`playerByLabel`). Lists with no shared names are
exactly as before. The admin portal counts by id too (`careerFor(names, rows,
id)`, `sharedMatches(…, idA, idB)` via `isPlayerLabel`), and its Unlinked names
section ties the rest by hand.

## Stats & MVP

**MVP points come from a points preset**, a third kind of preset next to
match and tournament presets. `calcPlayerPoints(bat, bowl, field, preset)`
gives one player's points for one innings: per run / four / six, batting
**milestones** (`battingMilestones: [{ at, pts }]`, runs; highest reached
only), not out, duck; per wicket, bowled-or-lbw extra, per maiden, per dot
ball, a **hat-trick** (`hatTrick`), **wicket hauls** (`wicketHauls: [{ at,
pts }]`, highest only); per catch / stumping / run-out; and optional economy
and strike-rate **bands** (`{ from, below, pts }`, from <= x < below, open
ends `null`, first fit wins; only after `minOvers` / `minBalls`; economy in
the match's own over length). Values may be decimals or negative. **Presets
from before the milestone lists** have fixed `thirty`/`fifty`/`century` and
`threeWickets`/`fourWickets`/`fiveWickets` values instead: `pointsMilestones(p,
"batting"|"hauls")` (ENGINE, tested) reads either shape, keeping the old
zeros (an old 50 worth 0 still caps the 30 under it), so a stored guest or
club preset counts exactly as it did; the editor saves the lists (a row worth
0 is dropped) **and** the old fixed fields mirrored from them (a 50 row →
`fifty`, else 0), which this version ignores but an app not yet updated reads,
so a club preset saved from a new phone still counts its 50s/100s/hauls on an
old one. No migration: club presets are jsonb. Dots, bowled/lbw wickets
and hat-tricks aren't in the bowling line: `inningsBowlerExtras(inn)` reads
dots from ball by ball (byes/leg byes are dots for the bowler; catch-up gaps
have no balls), bowled/lbw from each batter's `howOut`, and `hatTricks` from
ball by ball: three of the bowler's own deliveries in a row each taking a
wicket credited to them (not a run-out), across their overs; a wide/no-ball
with no such wicket is passed over, any other legal ball or a catch-up gap
ends the run, and each wicket in a row after the third adds half (4 in 4 =
1.5, 5 in 5 = 2) — old over events work too ("W" the bowler's, "Ro" a
run-out). Built-ins (`DEFAULT_POINTS_PRESETS`): **Club** (the default: a
wicket is about 15 runs, and a four +2 / a six +4 on top of their runs, since
most club games are 4-6 overs; milestones at 20 / 30 / 50 / 100, 10 a maiden,
20 a hat-trick, economy under 5 / 10 / 15 an over after one over; 10 a catch or
stumping, 15 a run-out, as much as a wicket),
**Classic** (the old fixed formula), **Fantasy T20** (bands, hauls, duck) and
**IPL MVP**. A guest's seeded copies keep the numbers they were seeded with
("Fill in from" a built-in takes the new ones). The editor's lists
(`POINTS_ROW_LISTS`, guest.js: milestones, hauls, both rate bands) take rows
with `+ Add` / ✕ (`points-row-add`/`-remove`), which first read the form into
the draft (`parsePointsPresetForm(f, true)`) so nothing typed is lost.
Described in plain words by `describePointsPreset` (the ⓘ), checked by
`pointsPresetError` (ENGINE, tested).

**Points are counted when stats are read, never stored**, with the preset in
use for that role: the guest's (`state.pointsPresets`,
`state.pointsPresetId` → `guestPointsPreset()`; seeded with the built-ins,
and an old save gets them through `load()`'s merge) or the club's
(`club_presets` kind `'points'`, `supabase/016_points_presets.sql`; the one
whose jsonb has `inUse: true` → its first → the built-in default:
`clubPointsPreset(clubId)`; `useClubPointsPreset` moves the flag). So editing
or switching a preset recounts every match. `pointsPresetFor(match)` picks
for one match. Player of the match is still worked out once, at completion,
and kept in `match.motm` — a preset change doesn't move it. **Premier uses
no points**: its leaderboards pass `{ points: null }` (no MVP table) and a
Premier-opened profile shows no MVP points (its club tier mixes clubs whose
points differ); a club-opened profile's club tier does.

`aggregatePlayerStats(matches, preset)` and `pickMatchMOTM(match, preset)`
both fold innings stats through the same helper (`foldInningsIntoTotals`) so
a player's batting/bowling/fielding lines are summed consistently whether
you're looking at one match's MOTM or an all-time/tournament leaderboard.
The totals also keep highest score, 50s/100s, ducks, bowling innings, best
bowling, dots and stumpings for the leaderboard columns. A completed match is archived into
`state.matchHistory` exactly once (`maybeArchiveCompletedMatch`, guarded
by `match.archivedId`) right after `afterBall()` flips its status to
`"complete"` — that archive is the only source of truth stats/standings
read from. Editing a finished match (on Result, or later from history)
replaces its archive entry in place, so stats and standings follow it.
**Records** (`computeRecords`, now in `js/engine-history.js`, tested; the
Records tab, `renderRecords` in records.js) are worked out from the same matches
as the leaderboards, which pass them in as `renderLeaderboards(totals, { …,
matches })` — every caller does, so the tab is on guest, club, tournament and
Premier Stats. See "Records & history" below for the sections.

**By month or year** (`ui.statsPeriod = { kind: "all"|"year"|"month", key,
near }`, `statsPeriodFor` in stats.js). When a leaderboard's `matches` span more
than one month, `renderLeaderboards` opens with a picker (All time / Yearly /
Monthly, ‹ › between the periods that have matches; `near` keeps Monthly in the
year Yearly showed) and narrows everything under it to that period: the
headline numbers, the podium, the tables, Records and the player sheet (whose
title becomes "KICC · November 2026"); `totals` is counted again over those
matches. **A match's date is its tournament's start, not its own**
(`matchStatsTime`, ENGINE, tested): every match of a tournament counts on the
day its first match finished (`tournamentStartTimes`, over the screen's own
matches — not `created_at`, which may be the night before), so a club day that
runs past midnight, or a tournament that runs for weeks, stays in the month it
began; a match outside a tournament counts when it finished. Either way a time
before `STATS_DAY_START_HOUR` (5am) is the day before (`statsDayOf`; the player
sheet's and profile's match dates, `matchDateText`, show that day too). A match
with no `completedAt` is in All time only. So one tournament's matches all share
a month and its Stats tab never shows the picker. `statsPeriods` /
`matchesInPeriod` / `playerByPeriod` / `statsSummary` / `statsPeriodLabel` are
the ENGINE side.

**What a leaderboard shows** (stats.js): the headline numbers (`statsSummary`:
matches, the runs and wickets of every innings, the players' sixes), then per
table a **podium** (`podiumFor`/`podiumHtml`): the top three by the column the
table is sorted by, always that column's best-first (flipping the table never
makes a bottom three), only players with something in it, equal figures sharing
a place, #1 in the middle with a crown. Its title is "Player of the month/year"
on the MVP tab for a period, `opts.leader` ("Tournament MVP", which replaced the
guest tournament's old `.mvp-callout`) otherwise. Under it the table: places 1–3
wear medals and the sorted column a thin bar per figure (`leaderboardBars`; not
for a low-is-best column or best bowling). The player sheet (and My stats) has
the player's badge and, over more than one month, **Month by month**
(`playerMonthsHtml`: MVP points, or runs where there are none, the best month in
full colour). **Photos** (`playerAvatarHtml`): `players_public.photo` for a real
player id (`wantPlayerPhotos`, cloud.js: one request for every table's top three,
memory only — a photo is up to 80 KB, too big for the read cache — through
`safePhoto`, never spinning the tapped button), else initials; guest players have
none.

`computeStandings`' NRR follows the standard convention that an
all-out innings counts its full overs quota (not the fewer overs it
actually took) — this is a simplification, not a bug, consistent with
the run-out-crossing simplification above.

## Records & history (`js/engine-history.js`, records.js, player-history.js, charts.js, backup.js)

All pure ENGINE functions in `engine-history.js` (tested), worked out from the
completed matches when shown, never stored. **Only what a scorecard holds is
used**: anything per batter per ball (fastest 25/50/100, a batter's runs off a
bowler, partnership shares, opening/death overs) reads the over events'
`batter` (`inningsBallData`, `forEachBall`), so older matches and catch-up gaps
are left out of those, never guessed. Players by key (`linkedKeyOf`), "no names"
matches and placeholders out, as everywhere.
- **Records tab**: `computeRecords` returns seven sections — Batting, Bowling,
  Fielding, Partnerships, Match-ups, Teams (with `facts`: batting first v
  chasing, toss), Awards (player of the match from `match.motm`, matches, Lucky
  charm / Tough luck = best / worst win rate, `RECORD_MIN_DECIDED` 5) — plus the
  Honours board (`computeHonours`: every 50+, 3+ wicket haul, hat-trick, newest
  first). One section at a time behind chips (`ui.recordsTab`,
  `RECORD_SECTIONS`), each record a **full-width card** (two to a row cut long
  names short; names wrap, never mid-word). A record is `{ key, label,
  entries, tile, dir, note, bad, byWicket }`: `tile` = a career tally (its
  names open the player sheet, listed first), else rows that open their
  scorecard; places level beyond three are behind "+N more level · see all"
  (`ui.recordSheet = { view, key }`, `renderRecordSheetModal`, an overlay);
  `dir: "asc"` lowest is best; best economy needs a full over; a match-up
  entry (batter v bowler, the batter always first) has `pair` and shows each on
  its own line marked with a drawn **bat** (blue) or **red ball** (`roleTagHtml`,
  `ROLE_ICONS`: inline SVG, not emoji — 🏏 is bat *and* ball and emoji differ by
  phone; the shape, not only the colour, tells them apart; `aria-label` / title
  "Batter" / "Bowler") — so do the player sheet's match-ups and Compare's head
  to head;
  `bad` (ducks, lowest total, extras…) is never announced as "set". Each keeps
  `RECORDS_TOP` (3) places, equal values sharing one; empty records left out.
  Team records count every match (result-only too); player records skip "no
  names". Lowest total = all out or out of overs.
- **Partnerships** (`inningsPartnerships`): who was in is worked out like a
  scorer does — openers, then the next in `batting.order` after each wicket,
  retirements and returns from `inn.retirements` (each starts a new partnership,
  as `partnershipBase` does). `null` (shown as "not worked out") with a catch-up
  gap or a ball whose `batter` doesn't fit.
- **Phases** (`inningsPhases`): from the overs limit, first ~30% / last ~25%
  (each 1–10 overs; T20 1-6 / 16-20, 6 overs 1-2 / 5-6); none under 3 overs or
  without a limit.
- **Dismissals** come from `howOut` (`howOutParts`, the longest bowler name that
  fits), so old matches count; run-outs are nobody's. Match-ups
  (`computeMatchups`) add runs/balls/dots from the balls that say who faced.
- **Ratings** (`playerRatings`): per innings, scored against these matches' own
  averages (batting: runs × √(SR ratio, ½–2); bowling: wickets × the runs a
  wicket costs here + runs saved against the average economy, ≥ 0), weighted
  `RATING_DECAY` (0.85) per older innings, built up over `RATING_RAMP` (5)
  innings; 500 = average. The Batting/Bowling tables end with **Last 5**
  (`playerRecentForm`) and **Rtg** (`withRatingsAndForm`, stats.js), sortable.
- **A player's history** (player-history.js, `playerHistoryTop` / `Rest`): form,
  badges (`PLAYER_BADGES`, one per family, highest step), rating pills,
  milestones (`playerMilestones`: firsts and `RUN_/WICKET_/MATCH_MILESTONES`,
  each with `sofar` — the career up to and including that match — and `match`
  — their line, side, opponent, result, player of the match; a row opens to
  that summary, `more.ms`, with the scorecard a tap further), Over time
  (`playerCareerSeries`, one small chart per measure — never two scales on
  one), match-ups (each list **Best / Toughest**, `sortMatchups` +
  `MATCHUP_SORT_TEXT`: batting = most runs v out most then slowest; bowling =
  most wickets v most runs given away; `more.mu_faced` / `mu_bowledAt`). On the player sheet the career-long parts use
  `ps.allMatches` (the whole club / tournament / phone, `statsScope.all`), not
  the period on screen. Tools on the sheet: **Compare** (`ui.playerStats.compare
  = { key }`, `playerComparison`; back closes it first) and **year in review**
  (share preview kind `"year"`, `renderYearCanvas`). A profile gets a
  **Career** tab (club or Premier matches, never mixed, `ui.profile.careerScope`).
- **Live** (`liveHistory(match)`: the matches it counts with — `historyScopeFor`:
  the club's, or this phone's guest ones — cached per match): `historyMoment` /
  `wicketMoment` play a `record` (★, beats a best of `liveRecordMarks`) or
  `career` (a milestone number) stinger, ahead of a hundred / fifty; nothing
  until `RECORDS_MIN_HISTORY` (5) matches. `pickMilestoneNote` puts "8 to 500
  runs" on a pick sheet row (within 10%, ≤ 25 runs; wickets within 2).
  **Result** lists `newRecordsIn` (a single-match record now held outright, or a
  career lead taken by someone in it) — not when editing from history.
- **Charts tab** on every scorecard (`renderMatchCharts`, charts.js: worm, runs
  per over, the chase's run rate v needed, partnerships, phases). Plain SVG.
  Team colours are `--chart-a`/`--chart-b` (blue/orange, set by `applyTheme` per
  light/dark theme — not the accents, which some themes make too alike; checked
  for colour-blind separation on every theme's surface). Every chart has a
  legend or a title; wickets are the app's wicket red.
- `statsMemo(name, matches, extra, fn)` (records.js) caches these per set of
  matches (ids, finish times, scores, players, who-is-who lists).
- **CSV** (backup.js): the leaderboard head's `CSV` button asks for the table or
  every match; `csvCell` prefixes `'` to a cell starting `= + - @` (CSV injection).
- **Guest backup** (Settings → Your data): one JSON file of guest data only —
  matches without `clubId` (+ their kept logs), players, teams, presets,
  tournaments. Restore (`planGuestRestore`) only **adds** records this phone
  doesn't have (by id), checks each one's shape, never copies `__proto__` /
  `constructor` / `prototype` keys, never touches `state.match` or club data, and
  asks first with what it will add. In the Android app, mobile/web/native-bridge.js
  hands a non-image `<a download>` (backup, CSV) to the share sheet (needs an APK
  rebuild).

## Forfeiting a match

`forfeitMatch(match, forfeitingTeamKey)` is deliberately kept separate
from `matchResult`/`afterBall` — it can fire at *any* point (before
`match.innings[1]` exists at all, mid-first-innings, at the break,
mid-chase), so it doesn't try to compute a runs margin or reuse the
normal completion path; it just sets `match.forfeited`,
`match.forfeitedBy`, `status = "complete"`, and a result string
directly. The UI trigger (`askForfeit()` → the shared confirmation sheet,
`ui.confirm`) is checked *before* every other modal branch in `render()`,
so it can interrupt any of them at any time. Two consequences worth remembering if you touch this:
- `renderResult` guards `match.innings[1]` before rendering its
  scorecard (`match.innings[1] ? renderInningsSummary(...) : ""`) — a
  first-innings forfeit means it doesn't exist. Don't remove that guard.
- `computeStandings` handles `match.forfeited` matches in a separate
  branch: they count for played/won/lost/points, and for NRR **as far as
  the match got** — every innings started adds its runs and the overs it
  had faced at the forfeit (an innings in progress, its overs so far; an
  all-out one, its full quota as usual). Both branches fold NRR through
  `foldNrr`/`nrrOvers`, so the conventions can't drift apart; a side yet
  to bat adds nothing. If you change how standings fold in normal
  matches, check the forfeited branch still makes sense alongside it.

**Ending the chase asks whether a team forfeited** when it's cut short
(`inningsCutShort(inn)`, ENGINE, tested: an overs limit, overs and wickets
left). `handleEndInnings`' confirmation then has three required `choices`:
**No forfeit** (sub: the result the scores give, worked out on a copy) →
`endInnings` as before; **{batting side} forfeited** / **{bowling side}
forfeited** → `forfeitMatch`, the same as ⋯ → Forfeit (Result's Undo forfeit
walks it back); the button reads End match. **The first innings never asks**
(on request): ending it just confirms and goes to the innings break, as it
always did; a forfeit then is ⋯ → Forfeit. With no overs limit the chase
only confirms too: ending by hand is how such an innings normally ends.

`askForfeit()` passes the two teams as the confirmation's `choices`, so
picking a team and confirming are deliberately two separate taps rather
than firing on the first tap — unlike the wicket modal's simple types,
a forfeit is walked back by Result's "Undo forfeit" (`pushSnapshot()`
runs first; see "Reopening an innings & Undo after it ends") until the scorer
leaves Result, and after that by Change the forfeit (below). `forfeitTeamLine()`
(next to it) reports each team as `"Batting · R-W"` (the current,
in-progress innings), `"Bowling · R-W[ all out]"` (a team that has a
past, completed innings — including at the break, where they're
prospectively bowling next), or `"Yet to bat"` (no `innings` entry for
that team key at all) — this one function covers every point
`forfeitMatch` can fire from, so don't special-case "at the break"
separately from "mid-second-innings."

**Editing a forfeited match.** A forfeited match is edited like any finished
one — ball edits (edit / add / remove), name later, change a player, set the
final score, from Result or later from history — and **the forfeit stays**:
`settleMatchStatus` keeps a forfeited match `complete` with its forfeit
result, an innings the forfeit cut short stays where it was left (ball by ball
gives its short over a `+`, not "· now"), and a first innings that's no longer
over just means the forfeit came during it (an empty 2nd innings is dropped).
**One exception:** a change that ends the *chase* on its own — target reached,
all out, overs used up — means the match was decided before the forfeit, so
`dropOverruledForfeit` (ENGINE, tested; called by `replayMatch` and
`setScoresByHand` before settling) removes `forfeited`/`forfeitedBy`, the
result comes from the scores, and a note says why (shown in the preview and
the review). Set the final score in a forfeited match (`keepOpen` in
`applyScoreByHand`) doesn't end an innings the forfeit cut short, and refuses
a side that never batted (`inningsBegun`); its sheet reads "At the forfeit" /
"Didn't bat" and has no "carry on scoring" box. Reopening an innings waits
until the forfeit is taken back (`reopenInningsError`). `rebuildInningsFromScorecard`
also rebuilds an innings in progress (who had come in, who was bowling), for
a forfeited match whose kept log has gone.

**Change the forfeit** (`renderGoBackRow`'s `change-forfeit` →
`askChangeForfeit`, sheets.js; shown on Result for a forfeited match unless
"Undo forfeit" is the Undo) is the shared confirmation with two `choices`:
**Nobody: carry on the match** → `changeForfeit(match, null)` (ENGINE, tested)
puts it back where the forfeit stopped it (live / innings break / opening,
`settleMatchStatus`), with `reopenedFrom` like a reopen, so history keeps the
forfeit until it finishes again; **{other side} forfeited** →
`changeForfeit(match, key)`, applied with `applyBallEdit` (archive replaced in
place, player of the match again). Both snapshotted.

## Super over (`js/ui/match/super-over.js`)

A tied match can be settled by a super over. **It's a match of its own**
while it's played — `createSuperOver(entry, id)` (ENGINE, tested) builds it
from the tie's archive entry: same sides, over length and extras, one over
(`SUPER_OVER_OVERS`) and `SUPER_OVER_PLAYERS` (3) a side (2 wickets, fewer
for a tinier side), no last man stands, and the side that batted second bats
first (in a 2nd super over, the side that batted second in the 1st). It
carries `superOverOf: { id, n, tiedOn }` (the tie's archive id, which super
over, the tied score; in `MATCH_CARRY_FIELDS`, so a toss swap keeps it) and
`squads` from `superOverSquads` (each side's squad plus everyone who batted,
bowled or fielded for it), so the pick sheets list that side's players and
`playerSideConflict` stops anyone switching sides. So live scoring, Undo,
ball edits, catch-up, name later and the pick sheets need nothing new.
`matchResult` gives it "Lions won the super over" / "Super over tied".
**There's no limit:** a super over that ties is followed by another (its
Result leads with it), as often as it takes. From the 2nd on they're
numbered everywhere (`superOverName(n)`: "Tigers won the 2nd super over",
"3rd super over tied", the eyebrow, top bar, opening sheet and the
scorecard's list, which numbers the 1st too once there are several).

**It's never archived by itself.** `maybeArchiveCompletedMatch` hands a
super over to `syncSuperOver`, which puts `superOverRecord(so)` (innings
without logs, `n`, `battingFirst`, `result`, `winner` via `matchWinnerKey`, so
a forfeited one is won by the other side) into the tie's archive entry as
`superOvers[n - 1]`, through `writeSuperOvers` (`withSuperOvers` says the
result again, re-synced for a club; the tie's kept logs are untouched). The
tie's `matchResult` then reads "Match tied · Lions won the super over" (or
"· super over tied"). Like a reopened match, a finished super over that's
taken back (Undo, reopen) keeps its result in the tie until it finishes again
(replaced in place); `keepArchiveInStep` drops it (`dropSuperOver`) only when
Undo leaves the super over altogether (back to the tie's Result — starting
one from Result is snapshotted). Cancelling one leaves the tie as it is
(`cancelSuperOverText`).

**What reads it:** `matchWinnerKey` (a tie settled by a super over has a
winner) → `computeStandings` counts it as a win and a loss; NRR, player stats,
MVP, MOTM, records and `player_matches` only read `match.innings`, so the
super over is in none of them (ICC). `finishMatch` (afterBall,
`settleMatchStatus`) drops `superOvers` from a match an edit made no longer
tied. Display: `renderSuperOverSection` (the result, each side's balls,
batters and bowler) under the scorecard on Result, the completed-match sheet
and the print; a "SUPER OVER" card on the share image. `matchMotm` gives a
super over no player of the match.

**Starting one** (`startSuperOver`, `superOverError` ENGINE says why not:
unfinished, forfeited, result only, not tied, already settled): a tie's
Result shows `renderSuperOverCard` — first, with a primary button and the exit
button demoted (`.result-exit`), when `superOverCalledFor` (the match's
`superOver` flag, or a super over that tied); otherwise after the scorecards,
as a ghost button. The completed-match sheet offers it for a tie archived on
this device (`superOverStartBlocked`; not with a match on screen, not from the
public tournament page or a profile), checking a club match's cloud copy
first (`takeNewerCloudCopy` now compares and copies `superOvers` too).

**Presets:** match presets have `superOver` ("A tie goes to a super over";
`describeMatchPreset`'s "If tied" row, a "super over" tag via
`conditionTagsFor`), and so do tournament presets ("Tied matches go to a super
over"; `describeTournamentPreset`'s "Ties" row). `createMatch({ superOver })`
stores it on the match: match setup's checkbox is filled from the match
preset or a club tournament's `tournament_preset.superOver`, a guest
tournament match takes either preset's. Club presets are jsonb, so no
migration. The flag only decides how Result leads: any tie can go to a super
over, and one that's played always decides standings — the winner gets the
tournament preset's win points even when neither preset uses super overs
(tested through a guest tournament).

## Navigation: `state.view` vs `match.status`

Screen selection in `render()` checks `state.match` *first*: if a match
is in progress (`status !== "complete"`) you get the live/innings-break
screen — **unless `ui.awayFromMatch` is set**, in which case the normal
`state.view` chain runs instead. The menu (☰) stays in the top bar during
a live match; tapping any side-menu item sets `ui.awayFromMatch` (in the
`click` handler, next to the code that closes the drawer), and the match
is resumed via the top bar's green "Live · A v B" pill, a "Live match"
side-menu item, or Home's "Resume live match" card (all `resume-match`).
`awayFromMatch` lives in `ui`, deliberately **not** persisted: a reload
always lands back on the match (whatever the URL said — see "Page navigation"), so a scorer can never be stranded on
another screen with a match silently running underneath. While away,
`render()` suppresses every match modal (opening/batsman/bowler/wicket/
forfeit/match options), the ⋯ match-options icon is hidden, and match creation is blocked —
`renderMatchSetup` shows a "Match in progress" card and
`handleMatchSetupSubmit` returns early, so nothing can overwrite
`state.match`. Result (`status === "complete"`) is unchanged: it still
has no menu and exits only through its own "New match"/"Back to…" button.
If you add another path that calls `createMatch`, guard it the same way.
While away, the screen on show still loads its data: `render()`'s lazy
loaders (clubs, a club's data, a club tournament) go by `viewShown` (no
match, or one in progress the scorer is away from), never by "no match" —
that guard left a club tournament's dashboard spinning until the match
ended. A club match's own club stays the one in `ui.club` (its roster is
what the pick sheets read on resume).

## Share & export

Both are dependency-free by design (see README) — no CDN libraries.
**Share images** (the Result scorecard, `renderScorecardCanvas`, and an ended
tournament's summary, `renderTournamentCanvas`) are drawn on a `<canvas>`
with a small kit in result.js: `SHARE_THEMES` (Night/Day), `shareHeader`
(app logo `icon-192.png` via `loadShareLogo`, "Cricket.lk"), `shareFooter`
("Scored with Cricket.lk · by Erantha Welikala"), `shareCard`/`shareText`/
`shareTable`, and `composeShareImage` (content on a tall transparent canvas,
then onto a striped gradient cut to the real height). Tapping Share opens a
**preview sheet** (`openSharePreview(kind)` → `ui.sharePreview`, an overlay;
the PNG blob is `sharePreviewBlob`, outside `ui`): pick the theme, then Share
(`navigator.share` with the file — this tap is the user gesture it needs) or
Save image (`<a download>`; the only button where files can't be shared).
**Export PDF** (`exportPdf`) is `window.print()` against the `@media print`
rules: a print-only branded header (`#print-brand`: logo, app name, what's
printed) and footer (`#print-foot`: "by Erantha Welikala", date) in
`index.html`, light cards with rules. A match (Result or the
completed-match sheet) always prints from the print-only `#print-root`
(`renderPrintableMatch`, `body.print-detail`), so nothing on screen changes
for a print and `document.title` (the PDF's name) is set to the match.
**Nothing is undone on `afterprint`**: on Android `window.print()` doesn't
block and `afterprint` fires before the preview captures the page, so the
old "expand, print, restore on afterprint" printed the wrong thing there.
`exportPdfCleanup` runs on the next `pointerdown` instead. The
tournament Summary tab has Export PDF too. **Any completed match** can be
shared or printed later from its scorecard sheet (`renderMatchDetailModal`:
`share-match-detail` → `openSharePreview("scorecard", match)`, whose
`ui.sharePreview.match` overrides `state.match`; `export-pdf-detail` →
`exportPdf(match)`, same `#print-root` path, since `#modal-root` never
prints). If you touch either,
keep them dependency-free; that was a deliberate choice, not an
oversight.

## Live scoring screen

**It is one fixed viewport — no page scroll.** `render()` toggles a
`live-mode` class on `#app` (in-progress, not away, not innings break):
`#app` becomes a `100dvh` flex column, the top bar and cards keep their
natural height, and the run pad (the only flexible child,
`flex:1 0 100px` with `grid-auto-rows:1fr`) stretches to fill what's
left. Two `max-height` media queries (760px, 700px, scoped under
`#app.live-mode` so they beat the later component rules) drop the
previous-over row and partnership row and shrink paddings so it still
fits on 640–667px phones. Nothing on the board may outgrow the screen:
the full scorecard is a sheet over it (`renderLiveScorecardModal`,
`ui.liveScorecard`, opened by the **Full scorecard** button), not an inline
expansion. Its body is the shared tabbed scorecard (`renderScorecard`, see
"Scorecards" below). It closes with ✕/Close/Back or when the
innings ends. The pick and wicket sheets (`.modal-backdrop.with-score`) keep
the **live board's own score tiles visible** above the sheet:
`showBoardAboveSheet()` (render.js, after every render and on resize)
measures `#app .score-bento`, sets `--board-h`, and `.board-through` makes
the scrim start below it (no blur, sheet capped to the space left, scrolls
inside). The scrim still takes every tap, so nothing under a sheet can be
hit. Only when there's no board to show does the fallback banner
(`renderSheetScore` → `renderScoreBento(match, inn, teamLabel)`) appear; the
opening sheet has it only in the chase. `.screen.live` still scrolls
internally as a safety net. **Full scorecard** and **End innings**
(`renderEndInningsButton(…, inline)`) are equal-width buttons in
`.live-links` under the Wicket bar. The top bar is `position:relative` in live mode — `sticky`
inside an `overflow:hidden` container offsets by the container's padding
and overlaps the first card. If you add content to this screen, re-check
it at 360×640 and 375×667, not just a tall phone.

`renderLive()`'s run pad is `[0,1,2,3,4,5,6]` plus an `UNDO` tile, laid
out as a 4-column `.run-pad.small` grid (8 tiles, 2 rows) — `5` was
added and the old separate "Wicket + Undo" `.action-row` pair was
folded into this one grid (`UNDO` is just another tile now, styled with
`.run-btn.undo`). **Seven or more runs** (overthrows) is the extras row's
narrow last button, `7+` (`ui.pendingExtra = "more"`): its sheet
(`renderMoreRunsModal`) picks the kind first (`ui.moreRunsKind`: off the bat,
byes, leg byes, or the runs on top of a wide / no-ball the match has) and has
tiles 7–12, each an ordinary `handleBallClick` ball — so Undo, ball edits
(whose run pad grows a `7+` / `+1` tile) and the commentary need nothing new.
Keep it out of the run pad itself (the 4×2 grid is the screen's anchor).

**Extras ask for their runs in a sheet.** Tapping Wide / No ball / Bye /
Leg bye opens `renderExtraRunsModal`, so an extra can't be recorded without
picking its value. `ui.pendingExtra` is both "is the sheet open" and which
extra (checked in `render()` after `wicketFlow`); its tiles are
`data-action="ball"` → `handleBallClick`, same as before. For a wide or
no-ball it asks for the **runs run or hit on top of the extra** ("Did they
run, or did it go for four?" / "How many off the bat (or run)?" — the base
run is a `+1 run` badge in the title): the big number on each tile is that
(= `event.runs`), with a word ("just the wide", "four", "six") and the
over-row chip plus the ball's total underneath (`Wd+4 · 5 total`). Byes and
leg byes start at 1. It's an overlay (back/Esc/Cancel close it, nothing
recorded).

**Nicknames toggle.** In a club match whose roster has nicknames
(`matchHasNicknames()`), the ⋯ Match options sheet has a "Show nicknames"
switch row (`toggle-nicknames`, `role="switch"`, `.toggle-pill`; persisted as
`state.useNicknames`; the menu stays open when it's flipped).
`liveName(name)` swaps in the roster nickname for display only — on the live
card, the full scorecard (`renderInningsSummary`), the innings-break
highlights and Result's condensed cards. The match, `howOut` text, archive,
stats and share image keep real names. Guest matches never show the toggle.

`renderOverRow()` (next to `ordinalSuffix()`, just above `renderLive`)
draws one row of the ball-by-over rail — the *current* over from
`inn.currentOverEvents`, and the *previous* one (dimmed) from
`inn.overs[inn.overs.length - 1].events` when it exists. It shows every
delivery plus a dashed placeholder per *legal* ball still to come
(`inn.ballsPerOver` minus legal balls so far), so an 8-ball preset renders
8 slots and a wide/no-ball fills a slot and adds one at the end. The chips
sit in `.over-balls`, a sideways strip with no scrollbar (label and total
stay put); `focusLatestBalls()` (after every `render()` and on resize)
scrolls it just far enough to show the latest ball and the next empty slot,
and `.more-left`/`.more-right` fade an edge with balls hidden past it. The
extras row (`Wide`/`No ball`/`Bye`/`Leg bye`) also adapts its own
column count to however many are enabled for the match (`match.wideEnabled`/
`noBallEnabled`; bye/leg-bye are always offered), rather than a fixed
4-up grid with a gap when one's disabled.

## Match options: cancel, reversed toss, switching players

The top bar's ⋯ (and a link on the opening sheet) opens `renderMatchMenuModal`
— one sheet whose content follows `ui.matchMenu` (`"menu"`/`"squads"`),
checked in `render()` *before* the opening/batsman/bowler sheets so it can
interrupt any of them (`handleUndo` resets it). Its risky rows — toss
restart (`askSwapToss`), forfeit (`askForfeit`), cancel (`askCancelMatch`) —
close the menu and open the shared confirmation sheet.
- **Change who bats first** → `swapToss()` → `restartMatch(match, other)`
  (ENGINE): the same fixture from ball one, every playing condition kept, and
  the UI-only extras in `MATCH_CARRY_FIELDS` (`clubId`, `matchType`,
  `squads`, `guestNames`, `visitingSides`, `opponentName`, `anonymous`) copied over — add a field there if you add
  another UI-only match field that must survive a restart. Before anything
  is recorded (`matchHasStarted` false) it flips at once (the opening sheet's
  "Wrong toss?" link); after, the sheet asks first. Either way it
  `pushSnapshot()`s, and the opening sheet now shows Undo whenever snapshots
  exist, so a restart can be walked back.
- **Cancel match** → `cancelMatch()` → `leaveMatch()` (shared with Result's
  exit button): just drops `state.match`. Nothing is archived or synced,
  because archiving only happens on completion. No undo. Players already
  registered to a club roster during the match stay there.
- **Switch players** (only when `match.squads` exists) → `moveSquadPlayer` /
  `addSquadPlayer` (ENGINE, tested): change this match's squads only, never
  the saved tournament teams, and refuse anyone who has already batted,
  bowled or fielded (`playerHasPlayed`) — they'd end up on both sides.
- **Forfeit** opens the existing forfeit sheet.

## Loading indicators ("activity")

Outside live scoring, every network wait shows up automatically — nothing
per screen. `initAuth` passes `global: { fetch: trackedFetch }` to
`createClient`, so every Supabase request (data, RPC, auth) bumps one
in-flight counter (`activityStart`/`activityEnd`). After a 150ms grace (fast
calls don't flash):
- `body.is-busy` shows the thin `#top-progress` bar (static element outside
  `#app`, `pointer-events:none`), and `#busy-status` announces "Loading…" to
  screen readers;
- the button that started it gets `.is-loading` (spinner, label hidden, no
  second tap). The tap is captured in a capture-phase click/submit listener
  as a *descriptor* (`data-action` + `data-id`, or the form id), and
  `applyActivity()` re-finds it after every `render()`, so the spinner
  survives the screen re-rendering. A tap only owns the activity if a request
  starts within 400ms, so background sync never spins an unrelated button.
- `loadingHtml(text)` is the spinner placeholder for "nothing to show yet"
  (it replaced the plain "Loading…" hints).
`render()` sets `body.live-scoring` whenever a match is on screen (in
progress, not away), which switches all of this off: scoring stays instant.
The animations only run while something is loading (never on an idle,
always-visible control — see "Theme & sound"), and slow down under
`prefers-reduced-motion`. Don't add a new cloud call that bypasses
`supabaseClient`, or it won't be tracked.

## Confirmations: one shared sheet

Every "are you sure?" goes through `askConfirm({...})` (UI, next to
`renderSideMenu`), which sets `ui.confirm` and renders `renderConfirmModal()`
into its own `#confirm-root` layer **above every other sheet** — the sheet
underneath stays in the DOM (typed input included) while it asks. Options: `title`, `body` (trusted
HTML — escape names), `confirmLabel`/`cancelLabel`/`busyLabel`, `icon`,
`tone` (`"danger"` default, `"primary"`), optional `choices` (a required pick
before confirm is enabled — forfeit's team; `confirmLabel` may then be a
function of the pick, null before one), optional `fields` (text boxes under
the body, `[{ name, label, placeholder, maxLength, mustBe, required }]`: a
`mustBe` field — "delete", or a tournament's name — keeps confirm disabled
until it's typed (any case, extra spaces ignored), a `required` one until
it isn't blank;
`confirmReady(c)` is the one check; values live in `ui.confirm.values`, set by
the delegated `input` listener without a re-render, and render() keeps the
typed box's focus and caret; Enter in one confirms), `onConfirm(choice,
values)` (return nothing to close, `{ error }` to stay open with a message, or
a Promise of either — the sheet shows `busyLabel` meanwhile) and `onCancel`.
Esc cancels.
It currently covers: end innings, toss restart, forfeit, cancel match,
remove club player, delete tournament team, discard unsaved team edits,
move a player between tournament teams, new club player vs guest in the team builder,
end/reopen a tournament, delete a club match or tournament (typed "delete" +
an optional reason) and restore one from Recently deleted,
delete guest team/player, delete match/tournament/points/club presets, change or
remove an earlier ball, add a ball, set the final score by hand, change the forfeit, reopen an
innings, replace a wrongly picked player. **Don't add
`window.confirm()` or "tap again to confirm" buttons** — use `askConfirm`.
The wicket sheet's Confirm button is data entry, not a confirmation, and
stays as it is. `admin.html` keeps its own typed-confirmation prompts (it's
a separate page).

**A sheet's buttons stay in view.** A bottom sheet's own button row is a
`.sheet-actions` bar (css: "a bottom sheet's buttons stay in view"), sticky
to the sheet's bottom edge while everything above it scrolls — a long name
list never pushes Confirm / Pick later / Close off screen. It has to be the
last thing in the `.modal` (or the last thing in a form that is): its bottom
offset and negative margins cancel the sheet's bottom padding, like the team
builder's `.builder-bar`. Buttons in it are equal flex items (a `.primary`
twice as wide, `.undo-chip` its own size); don't give them inline
width/margin styles. The pick sheets' bar is Undo · End innings (when shown,
`renderEndInningsButton(…, "bar")`) · Pick later (`renderPickLaterButton(true)`);
the opening sheet's is Undo · Start innings; the wicket, retire, ball edit,
player and share sheets have Cancel/Back + their action; Match options, the
scorecards, name later / change a player, extras and sync have Close/Cancel.
**Sheets where everything has to be read or filled in first keep their
buttons at the end**, not sticky: the shared confirmation, Catch up the score,
Set the final score, Enter a result.

**Hints: only what isn't obvious.** Sheets and screens don't explain what
their controls plainly do ("Tap a team to see its players", "tap a column to
sort", what a bye is, "Strike has already been swapped") or repeat what the
confirmation that follows will say (what a replace / catch up / new name
does): those lines were removed. What stays: empty and loading states, why
something can't be done, state the scorer can't see otherwise (editing from
history, a gap's shortfall, offline), privacy notes, and conditional
"no match" lines. A "blank for no limit" is part of the field's label. Add a
new hint only if it passes that bar, and keep it to one short line.

**Drag down to close.** Every closable bottom sheet (`#modal-root` /
`#confirm-root` `.modal`) follows a finger dragged down from its top edge, or
from anywhere while scrolled to the top, and closes past ~120px or on a flick
(`sheetDrag*`, end of chrome.js; touch events, since pointer events lose a
vertical drag to scrolling). It closes the way back does — `cancelConfirm`,
else `closeTopOverlay()`, else Pick later for a pick sheet (`dragCloseSheet`;
Match options closes fully, not back to its menu page) — so unsaved-changes
checks still ask, and a sheet that stays open slides back. Sheets that can't
be closed (the opening sheet, a busy confirmation) don't move
(`sheetCanDragClose`). A new closable sheet needs nothing extra as long as
`closeTopOverlay` knows how to close it.

Re-rendering a sheet that carries `data-keep-scroll="<key>"` (the confirm
sheet, the team builder, and every in-match sheet: opening, new batsman/
bowler, wicket, extra runs, match options, ball edit) keeps its scroll position and adds `.no-anim`, so a
tap inside doesn't jump to the top or replay the slide-up animation. **Give
any new sheet a `data-keep-scroll` key**, or taps inside it will flicker.
`render()` also skips the backdrop fade when a sheet was already open
(sheet → sheet), the `.screen` settle on a same-screen re-render
(`#app[data-screen-key]`), the score pulse when the score didn't change,
and the pop on over-row chips already shown (`data-chip`).

## Page navigation: URL routes & the back button

Every screen has a hash route (`ROUTES`, UI section: `#/`, `#/teams`,
`#/clubs/<id>/admins`, `#/clubs/<id>/players/<pid>`, `#/clubs/<id>/tournaments/<tid>`,
`#/premier/players/<pid>`, `#/live`, `#/result`, …), so back, forward, reload
and a pasted link go through the browser's own history. **Existing code
doesn't change:** it still sets `state.view` (plus `ui.currentClubId` /
`currentTournamentId`, `state.activeTournamentId`, `ui.profile`) and calls
`render()`; `syncRoute()` at the end of `render()` builds the URL
(`routeFor()` → `buildRoute`) and records it. `popstate` goes the other way:
`applyRoute()` parses the URL (`parseRoute`) and sets that state, then
`render()` lazy-loads whatever the screen needs (club, tournament, Premier data,
a profile via `ui.profile.pending` → `loadPlayerProfile`). **Adding a screen:
add a `ROUTES` row** (and a lazy load in `render()` if it fetches) — nothing
else. `navKey()` gives `"match"` (in progress, not away), `"result"`, or
`state.view`; going to any non-live route mid-match sets `ui.awayFromMatch`,
and history-navigating off Result finishes that (already archived) match.

History rules — these are what make it work on phones:
- **Chrome skips history entries added without a user gesture** (back jumps
  straight out of the app). So an entry is only *pushed* while
  `navigator.userActivation.isActive` (a tap/key); redirects and async results
  *replace*. Nothing is pushed at boot or while handling a back/forward press
  (`navApplying`). The old one-entry "trap" was armed on `pointerdown`, which
  isn't a gesture for touch — that's why back didn't work on phones.
- **Opening the app with no screen in the URL** (the home-screen icon, the
  bare address: `start_url` has no hash) lands on **Home**, not on the
  `state.view` it was last saved with (a tournament, say): `boot.js` sets
  `state.view = "home"` when the route is `/`. A match in progress still comes
  back (render() shows it whatever the view), and a URL that names a screen
  (a reload, a link) still opens that screen.
- **Opened straight onto a screen** (reload, a link), the first tap
  runs `ensureNavBase()`: that entry becomes Home and the screen is pushed on
  top, so back lands on Home instead of closing the app (matters mid-match).
- **Replaced, never returned to:** setup screens and Result (`NAV_TRANSIENT`),
  Live → Result, sign-in/up once signed in, and whatever `leaveMatch()` leaves
  (`navReplaceNext`). Home is the first entry, so back at Home exits the app.
- **Sheets get their own entry** (same URL, `overlay: true`) when opened by a
  tap (`overlayOpen()`: confirm, side menu, sync sheet, player modal, team
  builder, match options, catch-up sheet, wicket sheet, extra-runs sheet, live scorecard, ball edit, set final score, name later, change a player), so back closes them even on the first
  entry; closing one by tap pops its entry again. The auto-opened pick sheets
  aren't overlays — `interceptNav` handles them.
- **Intercepted moves** (`interceptNav`, most specific first): close the top
  sheet (`closeTopOverlay`, which includes the extra-runs sheet) → the live match's pick sheet
  ("Pick later") → **"Leave live scoring?"** → in-screen
  sub-forms (preset editors, claim/merge) → unsaved input ("Discard your
  changes?", `formIsDirty`). The move is undone with `history.go(-delta)`
  (`navSettling` swallows the resulting popstate) and, on confirm, redone with
  `navBypass`. While it's being undone the URL isn't the screen's, so
  `syncRoute()` does nothing (`navHold`/`navSettling`) — writing then would
  overwrite the wrong entry.
- **On-screen back bars** (`go-view` on `.back-bar` → `backBarTo`) really go
  back when the previous entry is their target, otherwise replace this entry;
  both ask first about unsaved input (`leaveScreen`).
- **Typed input survives re-renders**: `captureFormDrafts`/`restoreFormDrafts`
  carry edited fields of each `form[id]` in `#app`/`#modal-root` across the
  `innerHTML` swap — only when the re-render left that field's default alone
  (so a preset pick still re-fills overs), and never for a just-submitted form
  (`data-submitted`, cleared on the next edit). Mark a control or container
  `data-nav-ignore` if it shouldn't count as unsaved input. A search box
  outside a form that must keep focus and caret through a re-render carries
  `data-keep-focus="<key>"` (Premier → Players' box does).
- Playwright's `goBack()` doesn't apply Chrome's skip rule, so it can't prove
  the gesture rule — test with `devices["Pixel 5"]` + `tap()` for the logic,
  and on a real phone for the rule itself.

## Scorecards: tabs and ball by ball

`renderScorecard(match)` (result.js) is the one full scorecard: a tab per
innings, then **Scorecard / Ball by ball / Commentary / Charts** (Charts: see
"Records & history"). Which tab shows is
`ui.scorecard = { inn, mode }` (`inn: null` = the latest innings), reset
whenever one opens — the live scorecard sheet, Result's full scorecard, and
the completed-match sheet. Ball by ball (`renderBallByBall`) lists every
over newest first from `inn.overs[].events` + `currentOverEvents` (bowler,
one chip per ball, the over's runs/wickets, the score at its end) — it only
reads the display strings and `runs`/`isWicket` that `recordBall` already
stores, so it works on every archived match. **Commentary** (third mode,
`"comms"`, `renderCommentary`) is one line per ball, newest first, with an
"end of over" row (runs, score, bowler figures): `inningsCommentary(inn,
{ name, anonymous })` (ENGINE, tested) builds it from extra fields
`recordBall` now puts on each over event (`kind`, `batter`, `freeHit`, and
for wickets `wicketType`/`outName`/`howOut`/`outRuns`/`outBalls`/`fielder`);
events without them (older matches) are read back from `display`. Each ball
also shows the striker's score after it. `commentaryBookends(match, idx)`
(ENGINE, tested) adds the opening note (toss + who bats, or the target) and
the closing one (why the innings ended, the target set, and after the last
innings `match.result`). The toss is the optional "Who won the toss?" tiles on
match setup / the guest tournament start form → `match.tossWinner` ("A"/"B"/
null; kept by `restartMatch`, so flipping who bats flips "chose to bat/field").
It states outcomes only, never invented shots. Every innings' card is
rendered (inactive ones `hidden`), and the print rules show them all, so
Export PDF still prints both innings.

**Completed-match sheet** (`ui.matchDetail = { match, view }`,
`renderMatchDetailModal`): result, chase line, date, player of the match
and the tabbed scorecard, over any screen. `open-match-detail` (data-id)
finds the match with `findCompletedMatch` — local archive, then the loaded
club tournament / club / Premier / profile match lists. It belongs to the
view it was opened on, is an overlay (back closes it), and is opened from
tournament fixtures, Home's Recent matches and club Stats' match list. For a
match archived on this device it also offers **✎ Edit match** (see "Editing a
finished match from history"), and otherwise says why not (`historyEditBlocked`:
another phone, result only, a match on screen) — except when opened
from a tournament's public page or a player profile (`ui.matchDetail.view`
`publicTournament`/`playerProfile`): those are view only, no Edit match and no
"why not" line, even for a match this phone scored. For a club match it
shows the loaded cloud copy over this device's archive (a fix made in the cloud
since), unless this device still has its own `match` upload queued for it.

## Catch up the score (`js/ui/match/catch-up.js`)

For a scorer who stopped updating the board: ⋯ Match options → **Catch up the
score**, or the opening sheet's "Already under way?" link. The sheet (one
form, `ui.catchUp = { rev, draft }`, `modalKey = "catch-up:" + rev` so
background re-renders leave typed input alone; add/remove row reads the DOM
into `draft` first, `catchUpEdit`) takes the innings as it stands **now**:
runs, wickets, overs (`parseOversInput`), the four extras totals, every
batter not already out plus new ones (status on strike / other end / out;
out → how, bowler, fielder), "bowling now" (required mid-over) / "bowled the
last over" (required at x.0), optional per-player runs/balls/overs, and
"This innings is already over". Review runs `catchUpError` (ENGINE, tested:
nothing goes backwards, overs ≤ limit, chase ≤ target + 5, wickets = batters
out, two at the crease (one with last man stands), side checks via
`playerSideConflict`, batters' runs ≤ runs off the bat, bowlers' overs/runs
≤ the totals, "nothing changed" refused), then the shared confirmation sheet
summarises it on a copy, and `applyCatchUp` (ENGINE) applies it after
`pushSnapshot()` (Undo walks it back). Names go through `registerMatchPlayer`.
What it leaves behind, if you touch the scorecard or commentary:
- **It's a step in the log** (`catchUpStep`, see "A score typed in part way"
  above): the balls before it stay editable, and its gap shrinks as they're
  filled in.
- **A gap entry in `inn.overs`**: `{ bowler: null, events: [], gap: { from/to
  balls, runs, wickets, batters, bowlers } }`, after the over in progress
  (pushed as `{ partial: true }`). `inn.overs` is no longer "completed overs
  only": ball by ball and `inningsCommentary` number overs from the running
  legal-ball count (an over after a gap can start part way, "Over 7 (part)"),
  and a gap resets the running score and figures. The live board hides the
  previous-over row after a gap and shows the over's unscored balls as `?`
  chips (`inn.partOverUnknown`, which also stops `recordBall` awarding a
  maiden for that over).
- **Gap wickets** go into `fallOfWickets` with `catchUp: true` and the catch-up
  score/balls (the real moment isn't known), so the partnership restarts
  there; the scorecard prints them as `3 Name (by 6.1)`.
- **The bowler pinned to an over** (`catchUpPins`): mid-over the current
  bowler, at x.0 the last over's (and next over's) bowler get the smallest
  ball count ≥ recorded that fits their spot in the over, unless figures were
  entered, which must fit.
- Anything not credited to a player shows as "not attributed"
  (`catchUpUnattributed`, `renderCatchUpNote`) and isn't in anyone's stats.
  `match.caughtUp` does **not** take the match out of player stats: the
  leaderboards, MVP, MOTM, profiles and tournament bests count every
  scorecard line it has, so a tournament's stats are always the sum of its
  scorecards. (They used to drop the whole match, which lost real figures —
  a 4-for was missing from an ended tournament's best bowling and a batter's
  runs didn't add up. Only "no names" matches are left out,
  `playerStatsExcluded`.)
- A "no names" match takes the totals only: the batters at the crease go out
  first, then placeholders, and `fillAnonymousSlots` refills the slots.
- A missed whole first innings: catch it up with "innings is over", start the
  2nd innings, then catch up again from its opening sheet.

## Result-only fixtures, ended tournaments, "no names" scoring

**Result only.** A tournament's Overview/Fixtures offer "Enter result only"
(`open-result-entry` → `ui.resultEntry = { view }`, `renderResultEntryModal`,
an overlay like the others): each side's runs and wickets, overs optional,
who batted first, and the conditions (prefilled from the guest tournament's
match preset, or a club tournament's latest match / first club preset).
`createResultOnlyMatch` (ENGINE, checked by `resultOnlyError`, overs parsed by
`parseOversInput`) builds an ordinary complete match with `resultOnly: true`
and empty innings, archived through `archiveMatch` (+ `syncMatchToCloud` for a
club), so fixtures and standings need nothing new. Blank overs are
`legalBalls: null`: `matchResult` drops "overs left", and `computeStandings`
counts that innings' full quota for NRR (or, with no overs limit, leaves the
match out of NRR). Its scorecard sheet shows the totals only
(`renderResultOnlyCard`).

**Ending a tournament.** "End tournament" (Overview, once a match exists,
`askEndTournament`) sets guest `t.endedAt` or club
`tournament_preset.endedAt` — saved with the `tournament.update` outbox op
(`updateClubTournament`; the jsonb is members-updatable, so no migration).
An ended tournament gets a **Summary** tab first (`tournamentTabs(ended)`;
`ui.tournamentTab = null` falls back to the first tab, and five tabs or more
scroll sideways, `.main-tabs.many` via `tournamentTabsClass`, with
`showActiveTabs()` after each render scrolling the one that's on into view) and hides the start/result buttons.
Summary = `tournamentSummary` (ENGINE, tested: final table, champion or joint
top, totals, MVP, most runs/wickets/dismissals, best innings/bowling, highest
total) plus "Share results" — `renderTournamentCanvas` through
`shareCanvasImage` (shared with the scorecard image; share sheet or PNG
download, still dependency-free). "Reopen tournament" clears it.
`tournamentContext()` gives both kinds (guest/club) one shape for these.

**"No names" scoring.** Match setup (and the guest tournament start form)
has an unticked "Score without player names" box → `match.anonymous`.
`render()` calls `fillAnonymousSlots` (ENGINE) first: every empty slot gets
a placeholder — "Batter N" in order, and each over's bowler "Over N" (one per
over, so no figures are invented and the consecutive-overs rule can't trip) —
so no name sheet ever opens. (With last man stands the batter who just came
in is a button — `batAloneInstead`, see "Optional limits" — for a side with
nobody left.) No squads, no fielder box, nothing registered to
guest players or a club roster, and these matches are skipped by
`aggregatePlayerStats`, `pickMatchMOTM` and `playerCareer` (placeholders
aren't people — `playerStatsExcluded`); team totals and standings count as
usual, and so do their sixes in a tournament summary.

## Tournament dashboards, leaderboards, profiles: tabs

Club and guest tournaments share one tab set (`TOURNAMENT_TABS`,
`ui.tournamentTab`, reset to `"overview"` on open): **Overview** (points
table, latest 3 results, start button), **Teams** (`teamCardHtml`: cards
collapsed to name + count, tap to show players — `ui.expandedTeamId`; club
edit/delete buttons stay on the card), **Fixtures** (start a match + every
completed match via `renderFixtureList`, tap → scorecard sheet) and
**Stats**. `renderLeaderboards(totals, { points, where, matches, title })` shows one table
at a time behind its own MVP / Batting / Bowling / Fielding / Records sub-tabs
(`ui.statsTab`, one row that shares the width) — everywhere it's used; with
`points: null` (Premier) the MVP tab isn't there, and Records needs `matches`
(see "Stats & MVP"). Every player is listed (Batting: everyone who batted,
Bowling: everyone who bowled) with a column per stat (`LEADERBOARD_COLUMNS`,
stats.js; the table's key number — Pts / R / W / Total — comes right after
the player, so a phone shows it without swiping). Tapping a column head
sorts by it (`stats-sort` → `ui.statsSort[table]`: best-first, again flips;
blanks last; ties by `LEADERBOARD_ORDER`, then name). Wide tables scroll
sideways inside their card (`.table-scroll`, never the page) with the player
column pinned, and keep their scroll across the re-sort. The player profile has **Profile / Stats / Matches** tabs (`ui.profile.tab`, so
it resets with each profile). All of them use `tabsHtml(action, tabs,
active, cls)` (common.js); `main-tabs` makes a top-level row equal-width.

**A player's own figures (stats.js).** Every leaderboard name is a button
(`open-player-stats`, `.name-btn`) opening the **player stats sheet**
(`renderPlayerStatsModal`, `ui.playerStats = { view, name, names, self,
matches, points, title }`): that player over the matches the leaderboard was
counted from (`statsScope`, set by `renderLeaderboards` from `opts.matches` /
`opts.title` — every caller passes a title: the tournament's or club's name,
"All-time", "Premier"). It shows the profile's batting / bowling / fielding
tiles (`careerStatsHtml`, clubs.js, shared with the profile's Stats tab),
where they rank (`playerRanks`, ENGINE, tested: MVP points, runs, wickets as
"#2 of 14", equal values sharing a place) and match by match
(`playerMatchRowHtml`, shared with the profile's Matches tab; each row opens
the scorecard sheet *over* it — `renderMatchDetailModal` comes first in
`render()`, and `closeTopOverlay` closes it first). It's a snapshot that
belongs to the view it was opened on, like `ui.matchDetail`. **The signed-in
player** with a claimed profile (`myPlayerSelf()`: `ui.identity.myPlayer`, or
the copy `fetchMyPlayerIdentity` keeps in the read cache, `cache.myPlayer`, so
it works offline) has their rows tagged **You** (`td.lb-me`), and their own
sheet counts every name merged into their profile ("Also counted: played as
…") and has **My profile** (`open-my-profile-from-stats`, `data-title` → the
Premier profile, `ui.profile.from = { view, label }` so its back bar returns
there). **Personal figures have a tab of their own**: a club tournament and its
public page add **My stats** last (`tournamentTabs(ended, list, mine)`, `mine`
= `myStatsIn(matches)`: they played in it; tab id `"me"`) with the same body
as the sheet (`playerStatsBodyHtml`, shared) plus My profile —
`renderMyStatsTab`. Overview and Stats carry nothing personal beyond the You
tags. `render()` loads `ui.identity` on `IDENTITY_VIEWS` (Account, the club
tournament dashboard, the public tournament page, club and Premier Stats).
No claimed profile, or they didn't play in it: no My stats tab (a chosen one
falls back to the first tab), names still open.

## Public tournament links (`supabase/017_public_tournament_points.sql`)

A club tournament's dashboard has **Share link** (`share-tournament-link` →
`askShareTournamentLink`, the shared confirmation sheet: what the link shows,
the link itself, unsynced matches / an unsynced tournament noted, "See what
they'll see", then the phone's share sheet or a copy). The link is
`#/t/<tournament id>` (`publicTournamentUrl`, view `publicTournament`), a
read-only page anyone can open, **signed in or not**: `renderPublicTournament`
(club-tournaments.js) with the dashboard's tabs minus Teams
(`PUBLIC_TOURNAMENT_TABS`; Summary first once ended, without Reopen), every
result opening its scorecard sheet (no Edit match there), Refresh, and
**Manage** for a member of the club (`openPublicInClub`, into the dashboard).
It works as a guarded lazy load like the others: `applyRoute` sets
`ui.publicTournamentId` (`openPublicTournament`), `render()` calls
`loadPublicTournament` → `fetchPublicTournament` (cloud.js) into
`ui.publicTournament` — `{ name, clubName, preset, matches, points,
loadedAt }`, or `{ missing }` / `{ error }`; a failed refresh keeps the page
and sets `refreshError`. Without a URL behind it (relaunched at `#/`) the
view goes Home. `tournamentContext()` has a `kind: "public"` branch, so the
Summary, its share image and Export PDF work unchanged.

**It reads only what the database already serves everyone**: the tournament
row (with `clubs(name)`) and its matches — both public read since 002/003 —
**straight from the server, never the read cache or the outbox**, so it shows
what the people the link was sent to see (a scorer's unsynced match isn't on
it). Team lists stay members-only (012), so there's no Teams tab. The one
extra is the club's MVP points preset: `club_presets` is members-only, so
017 adds `tournament_points_preset(_tournament_id)` (SECURITY DEFINER, anon +
authenticated) returning just the preset that counts — `inUse`, else the
first by `created_at`, with its row id merged in (the same pick as
`clubPointsPreset`), or null (the app then uses the built-in default, as for
members). If 017 isn't run the RPC errors and `points` is null: **no MVP
anywhere on the page** (`tournamentSummaryOf` drops it from the Summary and
its image) rather than points the club doesn't use. Guest tournaments live on
one phone, so they have no link (their ended Summary still shares an image).

## Innings break screen

`renderInningsHighlights(match, inn)` (next to `renderInningsSummary`)
is a **separate, condensed** view — top 3 scorers, top 2 bowlers,
extras inline — just for `renderInningsBreak`. It is not a replacement
for `renderInningsSummary`'s full batting/bowling tables, which Live's
Full scorecard sheet still shows. It reuses
the Live screen's `.matchup-head`/`.matchup-row`/`.partnership-row`
classes, since those are just a plain eyebrow-header-plus-data-rows
layout with nothing live-scoring-specific about them.

## Result screen

`renderResult()` defaults to condensed too, via a **third**, even
smaller view — `renderResultInningsCard(match, inn)`, one combined card
per innings (2 top batters + 1 top bowler, no extras line) — reusing
`ui.showFullScorecard` (Result only now; Live's scorecard is its own sheet,
`ui.liveScorecard`). Toggling it swaps the condensed pair for the tabbed
`renderScorecard` (all innings' full tables are in the DOM, one visible), so nothing is ever permanently
lost — this matters because "Export PDF" is just `window.print()` on
the DOM (see "Share & export" above) — for a match that's `#print-root`'s
full `renderPrintableMatch`, whichever view is on screen. `renderResultInningsCard`
is its own function rather than a parameterized `renderInningsHighlights`
call — its shape (one combined card, 2 batters/1 bowler, no extras) differs
enough from the innings-break version (two cards, 3/2, extras line) that
sharing one function would need more branching than just writing both.

`renderResultDetail(match)` (the "186-5 (19.1) chasing 185 · 5 balls
left" line under the result headline) is computed fresh from the raw
innings numbers, not reparsed from `match.result` — `match.result`
stays exactly the sentence `matchResult()`/`forfeitMatch()` produced,
since standings/fixtures read that string verbatim. It renders nothing
for a forfeited match (no real chase to describe) or when
`match.innings[1]` doesn't exist (a first-innings forfeit — same guard
the scorecard section already needs). `renderResultInningsCard` picks
the *winning* team's score to highlight in green the same way: compare
`i1.runs`/`i2.runs` directly, and show no highlight at all for a tie or
a forfeit.

## Match Setup, Presets & Tournament Dashboard

**Match Setup and the tournament Fixtures tab's "start a match" form stay
fully editable, on purpose** — a Design-canvas mockup for Match Setup
showed a chosen preset's conditions as a read-only confirmation card,
with a separate "Custom…" chip needed to unlock editing. That was
deliberately not adopted: picking a preset still just pre-fills every
field (`ballsPerOver`/`overs`/`players`/wide/no-ball/free-hit/fielder
checkboxes), and every field stays directly editable inline, same as
before this pass. Don't reintroduce a locked/read-only conditions panel
without discussing scope — it would remove the "start from T20 but tweak
overs to 15 just this once" flow, which today needs no saved preset at
all. `.tile-fieldset` (both screens' "Who bats first?" fieldset) is
purely a CSS reskin of that same idea, not a step toward locking
anything — it's still a real, submittable `<input type=radio>` group,
just styled as two tiles instead of native bullets via `label:has(input:checked)`.

**Every preset picker has an ⓘ** (`presetPickerHtml`, UI common): each chip
is joined to an info button that opens a panel under the picker spelling the
preset out in plain words — `describeMatchPreset`/`describeTournamentPreset`
(ENGINE, tested). It's a tap, not a hover tooltip (phones have no hover), and
it never picks the preset. `ui.presetInfo = { view, slot, kind, id }`; the
panel only shows on the view it was opened on; ✕, Esc or the same ⓘ closes it.
The tournament-preset editor's match-preset `<select>` uses the
`.select-with-info` variant (`presetInfoButtonHtml(kind, null, slot)`), which
describes whatever is selected and follows the selection. Use
`presetPickerHtml` for any new preset picker. **The panel describes the
preset its ⓘ was drawn from, not whatever has that id**:
`presetInfoPanelHtml(slot, shown)` looks in `shown` (the picker's list, the
leaderboard's `[points]`) before `presetForInfo`'s by-id search, because a
guest's seeded copy of a built-in keeps the built-in's id and the numbers it
was seeded with. A club with no presets of its own uses the built-ins, and its
ⓘ used to show this phone's guest copy instead (old or edited numbers that
weren't the ones counted). Pass `shown` from any new ⓘ.

`renderMatchPresetsTab()`/`renderTournamentPresetsTab()`'s "BUILT IN"
badge is informational only (id-matched against `DEFAULT_MATCH_PRESETS`/
`DEFAULT_TOURNAMENT_PRESETS`) — it does not gate Edit/Delete. Once
seeded, a built-in preset is an ordinary preset the user can freely
change or remove (see "Storage schema & migration" above); don't wire
the badge into any permission check.

**The Tournament Dashboard has no "next scheduled fixture" card**, even
though its Design-canvas mockup showed one (`"Sinhalese SC v Moors SC ·
Round 7 · not started"`). There's no data to draw it from: a tournament
(`createTournament`) only ever holds `teamIds` and `matchIds` (matches
already played) — there's no generated round-robin schedule, no concept
of "rounds," and fixtures are created ad hoc by picking any two teams
whenever a scorer wants (see `renderTournamentFixtures`'s own
team-picker form). Fabricating a "next up" fixture would mean guessing
at a schedule that doesn't exist. The dashboard's persistent "Start a
fixture" button (visible on every tab except Fixtures itself, and only
when `!state.match`) just jumps to the Fixtures tab, where that existing
ad hoc form already lives — it doesn't relocate the form itself.

## Home, Teams & Stats vs. their Design-canvas mockups

Home gained a "Recent matches" section (latest 3 of `state.matchHistory`
by `completedAt`), which needs only existing data. Stats now leads with the MVP leaderboard
(`.leaderboard.mvp`, gold-tinted, with Pts/M/Runs/Wkt/Fld columns and the
points preset it was counted with, ⓘ), under its period picker, headline
numbers and podium (see "By month or year" in "Stats & MVP"). (Its "stored on this device" and
"archived matches only" footnotes went with the hint cleanup — see "Hints:
only what isn't obvious".) `renderLeaderboards` is shared
with the tournament Stats tab and club Stats, so they pick this up too.

Deliberately **not** adopted from those mockups, each because it needs
something the app doesn't have (or would remove working behavior):
- Home dropping Players / the club switcher to four cards — those are
  real entry points. (Settings *was* removed from Home on request: it's
  reachable only from the side menu, `view: "settings"`. Don't re-add it.) (My clubs *was* removed from Home and the
  side menu on request: it is now reachable **only** through Account's
  "My clubs" button, `go-my-clubs`. Don't re-add it to either.)
- A combined "Teams & players" screen with an expandable team card and
  an all-players search box — Teams and Players are separate screens,
  and a live search field there would need its own handling — the one
  delegated `input` listener is scoped to the club add-player sheet's name
  field (see "Nickname, jersey no…" below), not a general search hook.
- The All-time/tournament scope chips on Stats — Stats scopes by *period*
  instead (All time / Yearly / Monthly, `ui.statsPeriod`), not by
  tournament: a tournament has its own Stats tab. (Highest score and best
  bowling *are* columns now: the totals track them.)

## Theme & sound

The visual theme lives entirely in `:root` CSS custom properties at the
top of `<style>` (`--bg`, `--panel`, `--accent`, `--accent-2`, radii,
shadow tokens) — retheme by changing those, not by hunting through
component rules. `THEME_PRESETS` (REFERENCE DATA) only overrides the
*color* variables (`--bg`/`--panel`/`--text`/status colors, applied by
`applyTheme()`); the *structural* tokens below it (`--radius-*`,
`--shadow-card`, `--shadow-btn`) are shared by every preset, which is
why a redesign of the shape language doesn't need to touch
`THEME_PRESETS` at all.

**The default theme is Sri Lanka** (royal-blue kit, lion-gold `accent`, a
bright blue `accent-2`): it's `THEME_PRESETS[0]` (the fallback for an
unknown id) and `defaultState().themeId`. Its colours are also written out
in `css/app.css`'s `:root` (the first paint, before `applyTheme()`; the
derived `-rgb`/`-light`/`-dim`/`-ink` values are `applyAccentVars`' own),
`index.html`'s `theme-color` and the manifest's `theme_color`/
`background_color` — change them together. Saves from before it became the
default carry `themeId: "midnight"` and stay on Midnight.

**The page background is a fixed layer, `body::before`**, behind the app, with
`html` filled with the solid `--bg`. Don't move it back onto `body` with
`background-attachment: fixed`: phones repaint a fixed background on every
scroll frame, fall behind on a fling, and showed a white layer until the
scroll stopped. The solid `html` colour is what shows anywhere not painted yet
(and the strip a hiding URL bar leaves, and iOS overscroll) — without it
that's white. Print hides the layer.

The current visual language is flat, not glass: panels are a solid/
translucent fill with **no `backdrop-filter`**, 2px borders, and hard,
unblurred offset shadows (`--shadow-card`/`--shadow-btn`, e.g.
`3px 3px 0 rgba(0,0,0,.35)`) instead of the soft blurred glow this app
used to have. The one deliberate exception is `.modal-backdrop`, whose
blur is a scrim behind the bottom-sheet modals, not a panel surface —
don't add `backdrop-filter` back to card/panel classes without a reason,
and don't remove it from `.modal-backdrop` by "consistency" reflex.
`.modal` itself (the sheet, not the scrim) got the same 1px→2px border
bump as everything else once modal content started actually using the
flat-design language (`.modal.danger` — the forfeit sheet — needed a
colored 2px border to read as a variant, which a 1px border couldn't
carry as clearly).

**Home's bento grid is one CSS rule, not per-screen markup:**
`.home-card.primary-card { grid-column: 1 / -1 }` makes whichever card
carries `primary-card` span the full row as a hero tile, in *any*
`.home-grid` — Home (guest or acting as a club) and the Premier dashboard reuse the same
two classes and get the hero treatment for free. Don't hand-roll a
different hero layout per screen; give the card `primary-card` instead.
Similarly, `.home-card-icon`'s rotating accent-color badge (gold → blue
→ green → red) is assigned purely by CSS `:nth-of-type` position on
`.home-grid button.home-card:not(.primary-card)` — there's no per-card
color field in the data or markup, so reordering or adding cards just
re-cycles the same four colors rather than needing a color choice per
card. `.brand-highlight` (the rotated sticker behind the Home wordmark)
is likewise pure decorative CSS with no JS behind it.

**Shared plain-screen primitives — reuse these instead of ad hoc markup
when a screen needs a section divider, a lone form, or a settings-style
row:**
- `.section-label` — the uppercase-eyebrow-with-bullet look (same as
  `.home-section h3`) for a bare in-page section heading, e.g. `<h3
  class="section-label">Invited</h3>` on club Admins or Settings. Don't
  leave a section heading as a plain unstyled `<h3>`.
- `.auth-card` — wraps a standalone form/profile block (sign in, sign
  up, account) in the same bordered-panel language every other screen
  uses, instead of a form floating directly on the page background.
- `.settings-row` — a bordered row for one labelled setting + its
  control (see the Sound row in Settings); pairs with `.settings-row-label`/
  `.settings-row-sub` for the two-line label.
- `.avatar-badge` — a circular initial badge (Account screen); purely
  decorative, computed from `profile.display_name` or the session email.
- `.tab-row`/`.tab-btn` (tournament dashboard tabs, presets tabs) render
  as solid chip toggles now, not underlined text tabs — same visual
  family as `.preset-chip`.
- `.leaderboard` (used by `renderLeaderboards`, shared across Stats, the
  tournament dashboard's Stats tab, and club Stats) is a bordered card per
  table now, not a bare table with a heading — and `tbody tr:nth-child(even)`
  zebra-striping is a global `table` rule, so any new table picks it up
  automatically.

`renderTopBar(canNavigate, onAuthScreen)` (next to `renderBackBar`, in
`UI`) is the **single sticky nav row** — hamburger-menu button (left,
only when `canNavigate`), sign-in button and sound toggle (right) — that
`render()` prepends before every screen's own html. The account slot on
the right is a "Sign in" button when signed out and a 👤 icon button
(→ Account) when signed in — hidden on the auth screens themselves and
during a live match. Account is deliberately **not** a Home card: it's
reachable only from that top-bar slot and the side menu, so don't add it
back to `renderHome`. It replaced three
independently `position:fixed` buttons that used to stack at top-right
(sound/sign-in/menu, each floating on its own); if you add a new
always-visible nav control, add it inside `renderTopBar()` rather than
introducing another fixed-position floating button, or it'll drift back
into the same stacking mess this replaced. While a match is actually in
progress (`state.match && state.match.status !== "complete"`), the left
side swaps the hamburger for a pulsing `.live-dot` + `"TeamA v TeamB"`,
and a ⋯ "Match options" icon joins the right cluster (see "Match options"
below; forfeit is one of its rows) — this is also why the old
per-screen "Forfeit match" link was removed from the bottom of both the
live-scoring and innings-break screens, so don't re-add it there.
The hamburger shows whenever there is no match or one is in progress
(see "Navigation" above); it stays hidden only on the Result screen,
whose own "New match"/"Back to..." button is the way out — a side-menu
tap there would only set `state.view`, and `render()` would keep showing
Result until `state.match` is cleared.

`SFX` (next to `escapeHtml`, in `UI`) is a tiny synthesized sound
engine — plain Web Audio oscillators, no audio files, so it stays
inside the no-dependency/offline constraints. It's muted by
`state.soundEnabled` (persisted, default on) and toggled by the sound
button inside `renderTopBar()`. **Don't add an infinite CSS animation to
`.topbar-icon-btn`/`.topbar-signin`** (or any other always-on-screen,
always-clickable element) — one was tried on the old sound toggle and
reverted because it never lets the element's layout "settle," which
breaks Playwright/automation click-stability checks and is a mild UX
annoyance besides. A static or short, non-repeating animation is fine;
`infinite` on a persistent control is not.

**Motion is one-shot and only for what's new** (css/app.css, the "more
motion" block). Every render replaces the DOM, so an animation plays only
when its content just appeared: a real screen change (`.screen` without
`.no-anim` — Home tiles rise in one after another, list rows settle, the
innings break and Result reveal top to bottom; Home's screen key includes
`state.activeClubId`, so switching role counts), a tab that changed
(`activeTabs`/`markTabSwitches` in render.js put `.tab-switched` on that tab
row and what follows it fades in), the side menu opening (it's `.no-anim`
while it stays open), a fresh form error (`showFormError` adds `.shake`), and
on Result a pop + shine, with confetti (`confettiHtml`) for a win only.
**Live moments**: a four, a six, a wicket or a batter's fifty/hundred
(`ballMoment`/`wicketMoment`, live.js; tested) play a broadcast-style
"stinger", in the look of live-stream cricket graphics: diagonal stripes sweep
across a dark band while a giant two-tone glyph (`MOMENT_GLYPHS`: 4 / 6 / W /
50 / 100; gold, green for a six, red for a wicket) punches in with a slanted
caption ("WICKET · Name"), plus a ring on the score tile. It's pure CSS (no
video files: the app stays small and offline). They're set as `liveMoment` where the ball is recorded (next to its
`SFX`) and played by `playLiveMoment()` at the end of `render()`, so a
re-render, undo or reload never replays one. The band is a `position:fixed`,
`pointer-events:none` element inside `#app` (so the next render removes it),
placed from measured rects: between the score tiles (left visible) and the run
pad, or the *final* top of a sheet the ball opened (`offsetTop`, since the sheet
is mid-slide); with under 90px there it covers the score tiles instead
(`.compact`). It's above the sheets' scrim (z 55) but always ends above the
sheet, and it never covers the run pad, so scoring goes on through it. Entrances use
`animation-fill-mode: backwards`, not `both`: a kept last frame would override
`:active`'s press scale for good. Keep them ≤ ~.35s (screenshots and
Playwright taps wait about that). All of it is off under
`prefers-reduced-motion` and in print, and `cap-lib.js` hides confetti and
moments so tutorial shots never catch one. A new entrance animation follows
the same rule: scope it to `.screen:not(.no-anim)`, or mark it `.no-anim` in
`render()` when it was already on screen. Content that should animate again
when it *changes* on the same screen (the stats podium and headline numbers for
another period, tab or column) carries `data-anim-key`: after a same-screen
render, an element whose key wasn't there before gets `.anim-new`.

## Editing dismissal types

`WICKET_LABELS` and the wicket modal's button list (the `types` array
at the top of `renderWicketModal`) are the two places a new dismissal
type needs to be added (e.g. "handled the ball", "obstructing the
field" — currently omitted as too rare to bother with). Both must
agree, and `recordBall`'s wicket branch needs to know whether the new
type behaves like a normal dismissal (clears `inn.striker`, always the
facing batsman) or like a run-out (clears whichever end the UI names).

`renderWicketModal()` is **one sheet**, not a menu screen that swaps to
a separate detail screen for caught/run-out — `ui.wicketFlow` doubles as
both "is the modal open" and "which type is currently selected"
(`"menu"` when open with nothing selected yet, or the type string once
one is). Tapping Bowled/LBW/Hit wicket still calls
`confirmWicket(type)` immediately, same one-tap speed as always — there
being nothing to enter for those, a second confirm tap would only slow
down the common case. Only Caught, Run out and Stumped
(`WICKET_FIELDER_TYPES`) set `ui.wicketFlow` to themselves and grow the
sheet (fielder box — "Keeper", optional, for a stumping — and for run-out
the `ui.runoutEnd` end-picker + `ui.runoutRuns` picker) below the same type
grid, ending in a Confirm button — still exactly two taps for those,
just without a full-screen swap. The ball edit sheet and Catch up ask for
the keeper on a stumping too. If you add a type that needs its own
extra input, follow this pattern (extend the sheet, don't add a new
screen) and add any new `ui.*` field to `resetWicketUi()` (sheets.js), which
every close/undo/success path calls, or it'll leak into the next wicket.

`renderNewBowlerModal()` lists every bowler in `inn.bowling.order` as a
**one-tap row** (name + figures) via `confirmNewBowler(name)` — shared
by both that click path and `handleNewBowlerSubmit`'s form path, so the
"can't bowl two in a row" check only needs to live in one place
(`handleNewBowlerSubmit` still re-checks it for the typed-name path;
`confirmNewBowler` itself also guards it, so a stray `pick-bowler` call
can't bypass it either). The previous over's bowler
(`inn.lastOverBowler`) is filtered out of that tappable list and shown
separately, struck through and disabled — don't just disable their row
with the same styling as the others, the mockup (and the current CSS)
deliberately makes it read as "not an option" rather than "option,
temporarily off." **Both groups are always listed** — "Already bowled" and
"Yet to bowl" (+ "Other club players") — in the order `match.freshBowlersFirst`
says (the match preset's choice; off = already bowled first, as before).

**The new-batsman / new-bowler sheets list players as one-tap rows** (no
dropdown): a box on top filters the rows as you type (`applyPickFilter`, DOM
only) and its button takes a name that isn't listed; the rows are
`pickCandidates` (+ "Already bowled" with figures) and call
`submitNewBatsman`/`submitNewBowler`, so every check applies. **With squads,
nobody is left out of the rows**: under the squad's section, everyone else on
the list it came from (the club roster or guest players, outside both squads:
a late arrival, a sub) is a section of its own — `pickPoolOthers`,
`othersSectionLabel` ("Other club players" / "Other players" / "Lend a club
player"), common.js. That goes for every row list: opening, new batter / bowler,
fielder, Wrong batter? / Wrong bowler?, Who was it?. They used to be reachable
only by typing the exact name. `noneLeft` (what puts "bats alone" / All out on
top) still reads the squad only, and `confirmUnlisted` still asks about a typed
name outside it. The list sits
straight under the box; nothing is focused when a sheet opens (no keyboard
until the scorer taps the box). **"Continue without naming"** (`pickUnnamed`,
`renderUnnamedButton`: the first thing in the form, above the search box, one
compact accent-tinted button whose sub-line names the placeholder) fills the slot with a placeholder,
`Bat ?N` / `Bowl ?N` (`nextUnnamedName`, numbered across the match, kept
short for the board; ENGINE, tested), so scoring goes on. Placeholders are never
registered (`registerMatchPlayer`) and are skipped by
`foldInningsIntoTotals` and tournament bests. Wherever a ball can be edited
(`ballEditAllowed`), a placeholder's name is a button (`unnamedNameHtml`: live
board, `renderInningsSummary`, ⋯ Match options rows, Result's "Still
unnamed" card) opening `ui.nameLater` (`js/ui/match/name-later.js`, an
overlay): pick or type who it was → `nameUnnamedError` (side, already batted,
two overs in a row) → `nameUnnamedPlayer` (pure: rewrites every string/key in
the match, log included, merging a bowler placeholder into someone who
already bowled) → `applyBallEdit` (snapshot, archive replaced in place). A
finished match asks first (Result has no Undo).

**A wrong player picked is replaced, not undone.** Every real name on the
live board and in `renderInningsSummary` is a button too (`playerNameHtml`,
name-later.js: `.name-btn`, a dashed underline; it prints as plain text) where
`canReplacePick` (`ballEditAllowed`, not "no names") and the innings has a
log; ⋯ Match options → **Change a player** lists the match's batters and
bowlers first (`ui.replacePick = { choose: true }`; back returns to it).
`ui.replacePick = { inn, role, name, overs }` opens **Wrong batter? / Wrong
bowler?** (an overlay): the side's one-tap rows (`replaceCandidates`, each
checked by `replacePickError`) or a typed name, then the shared confirmation
says what moves (a bowler's new figures) → `applyBallEdit`. ENGINE
(`replacePick(match, spec)`, tested) never hand-edits figures: it changes the
pick in that innings' **log** and replays it (`replayInnings`), so stats,
`howOut` text, fall of wickets, ball by ball and commentary all follow. A
batter is renamed in every log entry of that innings (`open`/`bat`/`retire`,
each ball's striker/non-striker, catch-up data) and in `logBase`; a bowler
only for the overs chosen (`bowlerSpells(inn, name)`: one per over, keyed by
its `overBowlerSequence` position, the over going on included — the sheet
picks that one if they're bowling now, else all of them): the `bowl`/`open`
entry before each over's first ball and those balls' `bowler`, plus
catch-up data when all their overs move. Only that innings changes — the same
name in the other innings, and fielders (fixed on the ball), stay. Refused:
someone who already batted in that innings, the other side, two overs in a
row, an over whose bowler came from a catch-up, a bowler from before the log
(`logBase`). Placeholders still go to "Who was it?".

**The opening sheet** is three slot tiles (`OPENING_SLOTS`: `striker` "On
strike", `nonStriker` "Other end", `bowler`) and, under them, **one list**:
the lit slot's side as one-tap rows (`openingChoices` → `pickCandidates`,
minus the other two picks), shown straight away so nothing has to be typed.
A tapped row (`opening-pick` → `setOpeningPick`) fills the lit slot and lights
the first one still empty (openers, then the bowler); tapping a tile
(`opening-slot`) re-picks it. The search box filters the rows and its **Use**
button (or Enter, `data-pick-enter`) puts a typed name in the lit slot. Picks
live in `ui.opening` (keyed by innings and batting side, so a toss swap or the
2nd innings starts fresh; cleared on Undo and on a successful start), and the
form's hidden `striker`/`nonStriker`/`bowler` inputs carry them to
`handleOpeningSubmit`, which still checks everything. **Start innings** is in
the sheet's sticky bar (with Undo after a restart), disabled until all three
are picked (the list goes away then).

**The fielder** (wicket sheet: caught / run out / stumped) is one-tap rows,
not a box with a dropdown (`renderFielderPicker`): the fielding side
(`pickCandidates(…, "fielder")`) under a search box, all shown, left aligned
like the pick sheets (`.fielder-row`, a bit shorter). A tap sets
`ui.wicketFielder` (ticked; again clears it; `resetWicketUi` resets it); typing in the
box drops a tapped row (the delegated `input` listener, DOM only). **The box
only searches** (on request: scorers typed part of a name, hit Enter, and "Kus"
got the catch): `handleWicketFielderSubmit` takes `ui.wicketFielder` only and
refuses text left in the box with nobody picked; Enter there just blurs it
(`fielderBoxEnter`; with no rows at all it's Add). Someone not listed comes in
through the box's **Add** (`addTypedFielder`: a listed name typed in full, or a
nickname / `#jersey`, is that player; anyone else goes through
`playerSideConflict` and `confirmUnlisted`, its answer kept in
`ui.wicketFielderPick` for `registerMatchPlayer`), which picks them; Confirm
records the wicket. The box is never `required` — the preset's rule is checked
on submit.

**Name search matches the start of words** everywhere names are filtered as
you type (pick sheets, the opening list, the fielder rows, `renderNameCombo`,
the team builder): `nameSearchKey(name, nickname, "#jersey")` (ENGINE,
tested) splits each into words (punctuation optional: "M.S." also as "ms",
"m", "s"; a label's "(Nick)" unwrapped) for `data-search`, and
`nameSearchHit(key, query)` wants every word typed to be the start of one of
them — "ku me" finds Kusal Mendis, "sal" doesn't.

**A typed name that isn't on the side's list asks first.** `confirmUnlisted`
(sheets.js, shared confirmation sheet) runs after the submit checks and
before anything is recorded, in `handleOpeningSubmit`, `submitNewBatsman`,
`submitNewBowler`, `saveNameLater` and the fielder's Add (`addTypedFielder`): a name not in `pickPool(teamKey)` (any
case) and not already playing for that side in this match is listed ("Add
players" / "Go back"). A side with no list (a guest with no saved players) never
asks, nor does a visiting side whose list is only the club roster to lend from
(`lendOnlySide`: a friendly's visitors); tapped chips/rows and placeholders
never do.

**Other in-match name boxes are a search-select, not a `<datalist>`.** Native
datalist popups proved unreliable on phones (options showed but couldn't be
tapped inside the bottom sheet), so Switch players' add box, the ball edit
sheet's fielder and the catch-up form's names have no `list` attribute; `renderNameCombo()` puts our own
`.combo-list` under each, hidden until the input is focused, narrowed by the
delegated `input` listener, closed on `focusout` (delayed; `pointerdown` on
an option is cancelled so the input keeps focus). A tap (`combo-pick`) only
fills the input — the form's own button still submits, so every check in
`handleOpeningSubmit`/`submitNewBatsman`/`submitNewBowler`/
`handleWicketFielderSubmit` applies. A name already typed or picked in
another combo of the same form isn't offered (`updateCombo`).
**The fielder in Edit ball and Catch up is a pick-or-add box**
(`renderNameCombo(…, { strictTeam })`, like the wicket sheet's fielder): typed
text is only a search, Enter never submits (the list stays open; with no
options it's Add), the list ends with **+ Add “…”** (`comboAddTyped`: side
check, `confirmUnlisted`, then `ballEditFielderAdded` / `catchUpFielderAdded`
keep the name and the answer in the draft for `registerMatchPlayer`), and Save /
the review refuse a fielder `fielderNameOk` doesn't know (not on the list, not
already playing for that side in this match, not added). Other combos still
take typed text.
All DOM-only, never `render()`. Options
come from `pickPoolAll(teamKey)` (the side's squad, then everyone else on the
club roster / guest list, `pickPoolOthers`; with no squad just that list; for a
friendly's visitors that's the roster, to lend from) filtered by the pure
`pickCandidates(match, pool, role)` in ENGINE (tested): batters drop anyone
out/at the crease, bowlers drop anyone who's already bowled (they keep their
figure rows) and the last-over bowler, every role drops names already on the
other side. Other forms (setup team names, guest Teams) still use datalists.
In a club match each option also carries the roster's nickname and `#jersey`
(`rosterEntryFor` → `data-search`, `nameSearchKey`), so typing either narrows the list, and
every in-match submit (openers, new batsman/bowler, fielder, Switch players)
passes the typed text through `resolveTypedName` → the pure
`resolvePlayerAlias(value, roster)` (ENGINE, tested): an exact name wins,
else a nickname or `#7` matching exactly **one** roster player becomes that
player's name; an ambiguous or unknown value stays as typed. This keeps a
typed nickname from being recorded as a brand-new player. Guest mode has no
nicknames, so nothing changes there.

## Testing

No formal test suite is checked in as project policy, but `test.js`
(requires `npm install` for `jsdom`, run with `node test.js`) covers the
engine end-to-end: strike rotation, over completion forcing a bowler
change (and blocking the same bowler twice in a row), wides/no-balls/
free-hit, standard wickets and run-outs, all-out ending an innings
mid-over, a full two-innings match through to the result string, a
session surviving a reload, undo, non-6-ball presets, configurable
wide/no-ball run values, fielder credit on catches/run-outs,
`calcPlayerPoints`/`aggregatePlayerStats`/`pickMatchMOTM`/
`computeStandings`, and the v1→v2 storage migration. Extend it rather
than deleting it when you touch the engine or storage — it's cheap
insurance against exactly the kind of off-by-one that this codebase is
full of (over boundaries, strike rotation parity, free-hit timing).
The jsdom page has **no network** (`OfflineLoader`): boot's `initAuth` would
otherwise download supabase-js from its CDN and, whenever that landed, reset
`session` in the middle of a later test (it failed at random). Tests that need
a cloud put in their own stand-in `supabaseClient`.
Note that `DB`, `STORAGE_KEY`, and `LEGACY_KEY` are declared with `var`
specifically so `test.js` can reach them as `win.DB` etc. — a classic
(non-module) script only exposes top-level `var`/`function` bindings on
`window`, not `const`/`let`, so don't "clean up" those three back to
`const` without checking what breaks.

For UI changes, drive the actual page in a browser (Playwright/
`chromium-cli` against a local `serve .`) rather than trusting the
engine tests alone — the null-slot-driven modal sequencing in `render()`
is the kind of thing that looks right in isolation and breaks in
practice.

## Cloud accounts & Supabase

Cloud features (clubs, tournament organizing, player claiming — see the
implementation plan for the full roadmap) are layered on top of the
originally 100%-local app via Supabase (Postgres + Auth + Row Level
Security), added in the `CLOUD` section (`js/cloud.js`). Two constants,
`SUPABASE_URL`/`SUPABASE_ANON_KEY`, gate all of it — left blank (the
default in this repo), `initAuth()` returns immediately, no network
request is made, and every screen behaves exactly as it did before cloud
work started. **Local guest scoring must never be made to depend on
these being set.**

`supabase-js` is loaded dynamically (`loadSupabaseLib()`), not via a
static `<script src>` tag — a static tag blocks the parser on that
fetch, which stalls the whole inline script (including `createMatch` and
friends) until it resolves or times out. This bit `test.js` once already
(a 50ms boot wait isn't enough to wait out a network fetch); don't
reintroduce a static Supabase `<script>` tag.

`session`/`profile`/`isAdmin`/`supabaseClient` are plain top-level `let`
bindings, not fields on `state` or `ui`, and deliberately so:
- `state` is JSON-serialized whole by `DB.save()` — a Supabase session
  object has no business in that blob, since `supabase-js` persists its
  own session separately (see `makeCloudAuthStorage()`, which routes
  that persistence through the same `window.storage` → `localStorage` →
  memory tiers `DB` itself resolves, via `DB.rawBackend`).
- `ui` gets wholesale-reset (`ui = defaultUi()`) at a few points, e.g.
  finishing a match — putting session state there would silently sign
  the UI "out" (until the next auth refresh) every time a match ends.

One consequence worth knowing if you write jsdom-based tests against
this: top-level `let`/`const` bindings (unlike the `var`-declared `DB`/
`STORAGE_KEY`/`LEGACY_KEY`) are **not** reachable as `win.session` etc.
from outside the page's own script realm — that's standard JS behavior
(global `let`/`const` land in the lexical environment record, not on
`window`), not a bug. To poke them from a test, inject and run a script
*inside* the jsdom document (`doc.createElement("script")` with
`textContent`, appended to `doc.body`) so it shares the same global
lexical scope, rather than assigning `win.session = ...` directly.

Schema/RLS migrations for each cloud milestone live in `supabase/`
(`001_accounts.sql` for Milestone 1 — profiles, the platform-wide
`admin_users` table, and the auto-provisioning trigger on
`auth.users`), run by hand in the Supabase SQL editor. There is no
migration tooling/CLI wired up — add new files there in order as later
milestones land, and don't collapse them into one file retroactively.

Adding a player to a club roster goes through the
`add_player_to_club(_club_id, _name)` RPC (`supabase/005`, redefined in `009`
to return `{ id, created }`), which finds the player in the global `players`
table by exact, case-insensitive name (or a merge alias), **creates them there
if they aren't** (so they appear on the Premier screens too, with the adding
club recorded as `origin_club_id`), and adds the `club_rosters` row — all
in one server-side step. `created` matters: only a *new* player's profile is
editable by the adding club (see "Ownership, claiming & merging" below). It has to be an RPC: the base `players` table is
only readable by the claimant or an admin (so `phone` can't leak), which
means a client-side `insert(...).select()` of a brand-new global player is
rejected by RLS for ordinary users. Don't put the two-step
find-or-insert back in the client, and don't go back to `ilike` for the
name match (it treats `%`/`_` in a name as wildcards). If the migration
hasn't been run, `addPlayerToClub` surfaces a "run 005" message instead of
failing silently.

**Guest data and club data are kept apart.** `state.players`/`state.teams`
are the guest (on-device) lists and are only ever offered in guest matches.
In a club match (`match.clubId`), `registerMatchPlayer(name, teamKey)` — the
one function match-time name entry goes through (openers, new batsman/
bowler, catch/run-out taker) — never touches them: the club's own side is
added to that club's roster and the global players table via
`addPlayerToClub` (005), and a **friendly's visiting side (team B) goes to
the global table only** via `addGlobalPlayer` → `ensure_global_player`
(`supabase/006_ensure_global_player.sql`), because visitors aren't members
of the home club. Practice and club-tournament matches are the club's own
people on both sides. Because both RPCs match the global table by exact
case-insensitive name, one person is one global row and can be on any number
of clubs' rosters. `suggestionPlayerNames()`/`suggestionTeamNames()` feed the
two datalists: guest lists normally, the club roster / the club's own name
in a club match or club match-setup, so guest names never surface inside a
club and vice versa. `render()` lazily loads `ui.club` for a club match (once,
guarded by `ui.clubRosterLoading` — it survives a reload, `ui` doesn't).
**Guest players are strictly local.** They live only in `state.players` /
`state.teams` on the device, are only used in guest mode, and are never sent
to the cloud, added to any club, or added to the global (Premier) list —
nothing in the guest path calls Supabase. To keep that boundary visible:
while "Acting as" a club, Home swaps the guest Teams/Players tiles for a
"Club roster" tile (→ that club's cloud roster), and the guest Teams and
Players screens carry a "guest only" note. `purgeLeakedClubPlayers(st)` runs
once per device (`state.guestPlayersCleaned`, on `load()`) to remove the club
names that used to leak into `state.players`: a name is removed only if it
appears in a club match and nowhere guest (no guest match, not on a saved
local team). It's a name-based heuristic — a guest player who shares a name
with a club player and was never used anywhere else goes too; guest players
are temporary, so that's re-created by typing the name.
`purgeLocalClubMatches(st)` is a second one-time, per-device purge
(`state.clubDataReset202609`), added when the cloud's clubs, players and
matches were wiped: it drops every `matchHistory` entry with a `clubId` and
clears `activeClubId`, leaving guest matches and a match in progress alone.
Fresh and legacy installs get the flag set to `true` in `load()` (nothing to
purge), so it can never eat club matches scored after the wipe. Don't reset
the flag for a future wipe; add a new one.

**"Recent matches" and guest Stats are role-scoped too, never mixed.**
`state.matchHistory` holds every match archived on this device, guest and
club alike (club ones carry `clubId`), so each view filters it:
- **Guest** (Home, no club selected): `!m.clubId` only — and the guest Stats
  screen and Home's Stats-tile count use the same filter.
- **Club** (Home, "Acting as" a club): that club's matches only —
  `matchHistory` entries with `clubId === activeClub.id` merged by id with
  the cloud `ui.club.matches` (so a match scored on another device shows
  up); `render()` lazily loads `ui.club` for the selected club, guarded by
  `ui.clubRosterLoading`.
- **Premier** (its own screen, reached via the same switcher): the
  `level: "premier"` matches in `ui.premier.premierMatches`, under "Recent
  Premier matches".
`recentMatchesFor()`/`renderRecentMatches()` do the dedupe-sort-render for
all three; pass them an already-filtered list, don't widen the filter.

Known gaps: names entered in a club match while **signed out** aren't synced
(offline is fine now — see "Offline-first sync" below); outside a club tournament
there is no persistent club *team* entity (practice/friendly teams are just
the names typed at match setup) — see "Club tournament teams" below.

## Offline-first sync (outbox + read cache)

Everything a scorer does with club data works offline and syncs when the app
is next online. Three pieces, all in the CLOUD section:

- **Outbox** (`outbox`, storage key `cricket.lk.outbox.v1`, *not* inside
  `state`). Every club write goes through `submitCloudOp(kind, args)`: online
  with an empty queue it runs at once (so a form still shows e.g. "team name
  taken"); offline, on an offline session, or behind earlier unsynced ops it's
  queued. `syncNow()` replays this user's ops **in order** (re-reading the
  queue each step), stops at the first network failure, and marks a real
  database error `failed` (it waits in the sync sheet for Retry / Discard —
  failed ops are never retried or folded automatically). Triggers: boot,
  the `online` event, returning to the tab, a 60s heartbeat while anything
  is pending, and right after queueing. Kinds and their handlers live in
  `OP_HANDLERS`: `match`, `club.create`, `tournament.create`, `team.save`,
  `team.delete`, `preset.save`, `preset.delete`, `tournament.update`, `roster.add`,
  `roster.addExisting`, `roster.remove`, `global.add`. **To add a new club
  write, add a kind there and call `submitCloudOp` — never call
  `supabaseClient` directly for a write.**
- **Idempotent replays.** Creates carry client uuids (`newUuid()`; every such
  table's `id` is a defaulted uuid, `matches.id` is client text already), so a
  retry after a lost response hits a duplicate-*pkey* error, which `dupId()`
  treats as done. An update that matches no row (its create never made it)
  falls back to insert. `coalesceOp()` folds a second save of a team/preset
  into the pending one (keeping `isNew`), cancels create+delete of something
  never synced, and drops repeat roster/global adds of a name.
- **Temp player ids.** A roster add queued offline gets `tmp:<uuid>` so it can
  be picked into a team right away; when `add_player_to_club` returns the real
  id, `remapTempId()` rewrites every reference **in place** (queued ops,
  caches, the open team editor). `team.save` refuses to send a `tmp:` id (it
  fails with "waiting for X"), so a temp id can never reach the database.
- **Read cache** (`cloudCache`, key `cricket.lk.cloudcache.v1`, per user):
  the last server copy of `myClubs`, each club (`fetchClubDetail`, recent 30
  matches; online it loads *every* club match, paged by `fetchClubMatchRows`
  — it used to stop at the newest 50, so another device showed 50 of 59 —
  and keeps all of them for offline in IndexedDB, `clubMatchStore`, merged
  back by `offlineClubMatches`: a club outgrows localStorage, and a full
  localStorage makes `DB.save` fall back to memory, losing state on reload;
  cleared on sign-out) and each tournament (`fetchClubTournamentDetail`), plus
  profile/isAdmin. Separate key on purpose — running out of storage there can
  never cost the scorer's `state`. Offline (or on a network error) the
  fetchers fall back to it; either way `overlayClubData` /
  `overlayTournamentData` (pure, tested) lay this user's pending ops on top,
  and the tournament overlay also folds this device's archived matches for
  it, so standings count a match scored offline. Pending items render with
  a "not synced" tag.
- **Offline sign-in.** `sw.js` (cache `cricket-lk-v19`; the page and the app's
  own `css/`/`js/` files are network-first, refreshing the cache, so a deploy
  never mixes versions; those fetches are `cache: "no-cache"`, because GitHub
  Pages' `max-age=600` otherwise let the browser run the old code for up to 10
  minutes after a deploy, and install fetches with `cache: "reload"`) precaches the
  supabase-js CDN script and serves it stale-while-revalidate — keep its URL
  in step with `SUPABASE_JS_CDN_URL`. Offline, `supabase.auth.getSession()`
  can hang retrying a token refresh, so `initAuth` doesn't wait on it: it uses
  `storedOfflineSession()` (the user object from supabase-js' storage key),
  flagged `session.offline = true`; no request is ever made with it.
  `handleBackOnline()` (and a throttled check in `syncNow`) swaps in the real
  session. `onAuthStateChange` ignores a null session unless the event is
  `SIGNED_OUT`.
- **Online-only on purpose** (`needsInternet()`): sign in/up, inviting an
  admin, platform player search, profile contact/NIC and detail edits,
  claims/merges, Premier and player profiles, deleting a club match or
  tournament (one made offline and never synced excepted) and restoring one,
  and the admin portal. The
  server has to look something up or check a rule there and then.
  `friendlyError()` (via `showFormError`) turns a raw "Failed to fetch" into
  an offline message.
- **Personal data.** Contact number / NIC are **never queued**: an offline add
  with either filled in is refused with a message (add without them, fill in
  later). Sign-out (`doSignOut`, which clears local state *before* calling
  supabase-js, since that can hang offline) wipes the read cache, because it
  holds members-only rosters and teams. Queued ops stay on the device, tagged
  with their `userId`, and only sync for that user; sign-out warns via
  `askConfirm` if any are pending.
- **UI:** `renderSyncPill()` in the top bar (offline / N to sync / syncing /
  N not synced — static, no infinite animation) opens `renderSyncSheet()`
  (`ui.syncSheet`), which lists each queued change (`describeOp`) with Retry
  and Discard (confirmed) for failed ones.
- **Conflicts** are last-write-wins per row. Two devices editing the same
  team offline: the later sync wins. A unique-name clash surfaces as a failed
  op.

## Roles: guest, club, Premier — separate data, nothing shared

Every kind of data belongs to exactly one role and each role's screens read
only its own:

| | Guest (this device) | Club (cloud, per club) | Premier (cloud, global) |
|---|---|---|---|
| Players | `state.players` | `club_rosters` → `players` (via `addPlayerToClub`) | `players_public` (everyone, incl. friendly visitors) |
| Teams | `state.teams` | `tournament_teams` per club tournament (012; visiting teams, 018); otherwise names typed at match setup | derived from `level:"premier"` matches |
| Presets | `state.matchPresets` / `tournamentPresets` | `club_presets` → `ui.club.presets` | none (`PREMIER_STANDINGS_DISPLAY_PRESET` is fixed display config) |
| MVP points | `state.pointsPresets` + `pointsPresetId` | `club_presets` kind `'points'` (016), the `inUse` one | none — Premier shows stats only |
| Matches | `matchHistory` where `!clubId` | `matches` where `club_id` (+ local archive with that `clubId`) | `matches` where `level = "premier"` |
| Tournaments | `state.tournaments` | `tournaments` where `organizer_club_id` | — |

The role is `state.activeClubId` (Home's "Acting as"); Premier is its own
screen. Rules that keep it clean: club setup screens read
`matchPresetChoices()` / `clubPresetList(kind, clubId)`, **never**
`state.matchPresets` (a club with no presets of its own, once loaded, gets
the built-in `DEFAULT_MATCH_PRESETS` — reference data, not guest data — so
club and guest setup start alike); Home's tiles, its Tournaments list and the side menu
swap the guest Teams/Players/Presets/Stats entries for the club's own
**Players / Presets / Stats / Admins** (`clubPlayers` / `clubPresets` /
`clubStats` / `clubAdmins` views, opened by `go-club-view` from
`state.activeClubId`; each renders through `renderClubScreen` and shows only
that club's cloud data, with `clubMatchesFor(clubId)` merging the local
archive and cloud matches by id) while a club is selected. Admins (tile and
menu item) shows only when `isClubAdmin(clubId)` — the role in `ui.myClubs`
is owner/admin, which every member is today (002) — and lists the members,
pending invites and the invite form; club Stats ends with the club's full
match list (Home shows the latest 3). **A club has no dashboard of its own**:
My clubs → a club (`open-club`) sets `state.activeClubId` and opens Home, the
same as picking it in "Acting as", and leaving a club match lands there too.
The old `clubHome` view is gone; a saved `view: "clubHome"` or an old
`#/clubs/<id>` link becomes Home acting as that club (top of `render()`).
Every club view also sets `state.activeClubId` to its club, so its back bar
("Home", or the club's name on a tournament) lands on that club's Home even
when it was reached by a link. **A club tournament's club is its
`organizer_club_id`**, never just whichever club screen was open last: "Acting
as" only changes `state.activeClubId`, so `ui.currentClubId` can be another
club's. Home's tournament rows pass their club (`data-club`), `render()` puts
`ui.currentClubId` right once `ui.clubTournament` loads (dashboard and its
match setup), and Start match / Enter result only take the club from the
tournament. Before this, a tournament opened after switching clubs showed the
old club's name on its back bar, switched Acting as back to it, and filed a
match started there under that club. Club presets are edited on
`clubPresets` with the *same* forms (`renderMatchPresetForm(p, clubId)` etc.)
but their own actions (`club-*-preset`) and ui fields
(`editingClub*Preset`), and saved with `saveClubPreset` (a club's tournament
presets carry points config only — `matchPresetId` is unused there, match
presets are chosen at match setup). `matchPresetCardHtml`/`tournamentPresetCardHtml`
are markup-only and shared; pass each role its own list and action names.
`fetchClubDetail` is the single loader for a club's cloud data and `render()`
lazy-loads it for whichever screen needs it (one guarded block,
`ui.clubRosterLoading` — the fetch *in flight*, cleared when it lands, so a
club whose `ui.club` was dropped loads again). Club tournaments work the same
way (`ui.clubTournamentLoading`; a tournament that no longer exists falls back
to its club's Home). Entry actions (`open-club`, `open-club-tournament`,
`leaveMatch`, `goToView`) just set the ids and render — don't add a second,
explicit fetch there. **Club screens survive a reload** through
`state.viewClubId`/`viewTournamentId`, which `render()` keeps in step with
`ui.currentClubId`/`currentTournamentId` on every club view (those `ui` ids
aren't persisted). Without them, a saved club view came back with no id to
load and spun on "Loading…" forever. With nothing to restore, `render()`
falls back to Home rather than a spinner. Sign-out clears both. If you add a new kind of per-role data, add a row to
this table and don't fall back to the guest store for club/Premier.

**Player profiles (club + Premier).** Tapping a player on the club Players
screen or the Premier Players screen opens the `playerProfile` view
(`renderPlayerProfile`, state in `ui.profile`, not persisted): name, contact
number, NIC, and a career stats grid. Name and stats are public; **contact
number and NIC are personal data and are only ever returned by the database
to whoever may *manage* the profile (the claimant, platform admins, or — only
while unclaimed — members of the club that first added the player; see
"Ownership, claiming & merging")** — `supabase/007_player_profiles.sql`
adds `players.nic` and three SECURITY DEFINER functions
(`can_see_player_contact`, `get_player_profile`, `update_player_profile`);
everyone else gets nulls + `can_see_contact = false`, which the screen shows
as "Private". Never select `phone`/`nic` from the base table or add them to
`players_public`, and never gate visibility in the client alone — the client
just renders what the RPC returned (a signed-out visitor gets the public row
only). Editing contact details uses the same permission, and so does renaming
(see "Renaming a player" below). Field rules live in `normalizeNic` /
`isValidNic` / `isValidPhone` (Sri Lankan NIC: 9 digits + V/X or 12 digits;
contact: 7–15 digits, optional +), mirrored by the SQL checks, and are
tested in `test.js`. The club add-player form takes the name plus every optional
detail (contact, NIC, city, batting/bowling, keeper, photo — saved with follow-up
RPCs after `add_player_to_club`, and only when `created` is true). **Optional player details** (`supabase/008_player_details.sql`): batting hand,
bowling arm + style (`BOWLING_TYPES`), wicket-keeper, city and a photo. Unlike
contact/NIC these are **public** — they're columns on `players_public`, read
with `fetchPlayerDetails` — but editing uses the same permission
(`can_see_player_contact`, redefined in 009 — see below) via `update_player_details`, and all of it is one edit form on the
profile (`handlePlayerProfileSubmit` saves contact then details). Everything
is optional and displays as "Not set" when empty. If 008 hasn't been run the
select just fails and the profile shows a "run 008" hint to editors instead of
breaking (`details_unavailable`). The photo is stored inline as a small base64
JPEG in `players.photo` (no storage bucket): `resizeImageToDataUrl` centre-crops
to 240px and steps quality down to fit the 80,000-character column check, and
the file-input `change` handler updates the DOM directly (no re-render) so
half-typed fields survive. Anything read back for display goes through
`safePhoto()` — only base64 jpeg/png/webp data URLs ever reach `<img src>`, never
svg or remote URLs — keep it that way. The photo picker is a generic
`.photo-field` (`photoFieldHtml`: hidden `photo` input + `.photo-preview` +
`.photo-file-input`), shared by the profile editor and the club add form and
handled by `closest(".photo-field")` — no ids, so both forms can use it;
`playerDetailFieldsHtml`/`readPlayerDetails` are the shared fields/reader.
Labels/validation
(`formatBatting`, `formatBowling`, `playerDetailsError`, `safePhoto`) are pure
and tested.

Stats come from
`playerCareer(statsWho(id, [name, ...aliases]), matches)` — by the player's
id, and matches from before ids by name and alias (see "Player ids"), and **every profile shows two separate tiers — "Club matches" and
"Premier matches" — never a combined total**, whichever screen opened it (the
order flips: club-opened shows club first). **Inside each tier, batting,
bowling and fielding are separate sections** (a small "matches / MVP pts" line
on top, then Batting, Bowling, Fielding, each with its own tiles or a "hasn't
batted/bowled yet" line): batting = innings, runs, balls, highest (`*` if not
out), average, strike rate, not outs, ducks, 4s, 6s, 50s, 100s; bowling =
innings, overs, maidens, runs, wickets, best, average, economy, strike rate;
fielding = catches, run-outs, dismissals. `playerCareer` computes the
per-innings ones (highest, 50s/100s/ducks, best bowling) by walking the
matches itself, since `aggregatePlayerStats` only keeps totals — a 100 counts
as a hundred, not also a fifty, matching `calcPlayerPoints`. Premier = only the
`level:"premier"` matches (`ui.premier.premierMatches`, loaded on demand).
Club = a club-opened profile folds `clubMatchesFor(ui.currentClubId)` (that
club, with its MVP points); a Premier-opened profile folds **every club's**
matches the player appears in (`loadProfileClubMatches` → `fetchPlayerMatches`
→ `player_matches`, `supabase/019`, merged by id with this device's archive of
club matches; `ui.profile.clubScope = "all"`, the tier reads "all clubs"). 019
searches the public match data by name + aliases server-side, so it works for
anyone, signed out too, and never reads `club_rosters` (rosters stay
members-only). Before 019 is run (or on an error) it falls back to the
*viewer's own clubs'* matches (`fetchViewerClubMatches`, `clubScope = "mine"`,
"your clubs"). 019 still finds matches by name; the profile then keeps
only the ones whose label is this player (`playerTestFor`), so a same-named
player's matches it returns aren't counted. Economy uses 6-ball overs (like the
leaderboards).

**Matches tab** (`renderProfileMatches`, clubs.js): the same club + Premier
matches the Stats tab counts, newest first, through `playerMatchLines(names,
matches)` (ENGINE, tested: the player's batting/bowling/fielding in each match,
every alias, the side they played for, "no names" matches out) and
`playerMatchLineText` ("42 (28) · 1/14 (2.0) · 1 ct"), with the club (019's
`club_name`, kept in `ui.profile.clubNames`) and date. Each row opens the
completed-match sheet, **view only** from a profile (see "Completed-match
sheet"); `findCompletedMatch` also looks in `ui.profile.clubMatches`.

**Gotcha (fixed):** the submit dispatcher reads `e.target.getAttribute("id")`,
not `e.target.id` — the preset forms contain a hidden `<input name="id">`,
which shadows the form's `id` property, so `form.id` was an input element,
nothing matched, and saving *any* preset did a native GET submit (page
reload, nothing saved). Never name a form control `id`/`name`/`action` on a
form the delegated handlers dispatch by id without using `getAttribute`.

**Nickname, jersey no, roster removal & player modals** (`supabase/010_player_nickname_jersey.sql`).
`players.nickname` (≤24) and `players.jersey_no` (0–999, not unique) are
public profile fields on `players_public`, edited under the same manage rule
via `update_player_nickname_jersey` — called from `updatePlayerDetails` after
008's RPC. They're read with a fallback (`fetchPlayerDetails`/`fetchRosterRows`
retry without them) so nothing breaks before 010 is run (`kit_unavailable`).
`playerLabel()` renders `#7 Name (Nick)`; `parseJerseyNo` is the validator.
The club Players screen adds via a floating `+` (`.fab`, rendered *outside*
`.screen`, whose transform animation would otherwise capture a fixed child)
and opens add / edit as bottom-sheet modals from `ui.playerModal`
(`{kind:"add"|"edit"}`), layered in `render()` only off the live
screen. `render()` keeps an open player modal's DOM when its `modalKey`
hasn't changed, so background fetches can't wipe typed input — change the key
if the sheet itself needs to re-render. "Remove from club" (roster row ✕ or
the club-scope profile) asks first (`askRemoveClubPlayer` → shared
confirmation sheet) and deletes the `club_rosters`
row only (002's "members remove" policy; every member is owner/admin). The
global player, their stats and `origin_club_id` are untouched — so the club
that added an unclaimed player can still edit them after removing them (it's
also what lets clubs edit friendly visitors, who are never on a roster).

**"Already on the platform" suggestions in the add sheet.** Typing 2+
characters in the add-player name field runs `searchPlatformPlayers`
(`players_public` `ilike`, input escaped with `escapeLike`, public columns
only — never phone/NIC) from the app's single delegated `input` listener
(debounced, stale responses dropped via `suggestSeq`), and fills
`.platform-suggest` straight into the DOM (no `render()`, so typed fields
survive). "Add to club" inserts that exact player's `club_rosters` row **by
id** (`addExistingPlayerToClub`) — names aren't unique, so this is the way to
pick the right one of two same-named players; it never creates a player or
changes `origin_club_id`. Submitting the form still goes through
`add_player_to_club` by name, which joins an exact-name match instead of
creating one — the sheet's hint says so. Merge aliases aren't searched.

## Club admin invites & auth emails (`supabase/014_club_invites.sql`)

Supabase's built-in mailer only sends a few emails an hour for the whole
project, and we don't run our own. So **inviting an admin never sends
email**. `invite_club_admin` adds a *confirmed* account immediately (`ok`).
For an address with no account, or only an unconfirmed one, it saves a
`club_invites` row instead (`invited`, at most 50 per club, 30-day expiry).
The `on_auth_user_email_confirmed` trigger on `auth.users` then makes that
account an admin when the email is confirmed (on insert when confirmation is
off, on update when the link is clicked). **Only a confirmed email accepts
an invite**; otherwise anyone could register someone else's address and be
made an admin. The trigger swallows its own errors so it can never break
sign-up. Members see and cancel pending invites on the club's Admins screen
(`clubAdmins`, Home's Admins tile; `cancelClubInvite`). Like inviting, cancelling is online-only and doesn't
go through the outbox. An older client shows its "no account" text for
`invited`. The `not_found` result now only comes from a server without 014.

**Sign-up / confirmation emails are queued when rate-limited**
(`authMail`, CLOUD). A 429 from `signUp` or `resend` (`isAuthRateLimit`)
is never shown raw. The job waits and is retried on its own
(`authMailDelay`: 1m, 2m, 5m, then every 10m, up to
`AUTH_MAIL_MAX_TRIES`), and `renderAuthMailCard()` shows its state on Sign
in / Sign up: queued (try now / cancel), sending, "check your inbox"
(resend), unconfirmed (sign-in got `email_not_confirmed` → resend), or
failed. A queued sign-up keeps the password so it can retry, so **the job
is memory-only, never stored**. Closing the tab drops it, and the card says
so. Once the sign-up goes through, the password is dropped and the job
becomes a resend. Like `session`, it's a top-level `let`, not a `ui` field.
**Resend waits after each email** (`authResendWait`: 1 min, then 2, then 5;
`job.sent`, `job.cooldownUntil`): the button is disabled with a "Resend in
0:42" countdown, ticked in the DOM by `tickAuthCooldown` (no `render()`, so
typing in the sign-in form isn't disturbed), and `sendAuthMail` ignores a tap
meanwhile. Supabase also allows one email per address a minute and answers a
sooner one with a 429 "only request this after N seconds" (`authRetryAfter`):
for a resend that's just a countdown of N on the card, never the hourly
"email limit reached" queue (it used to be shown as that, so Resend looked
broken); a sign-up retries after exactly N (`job.shortWait`).
Covered in `test.js`. A real fix for volume is custom SMTP in the Supabase
dashboard, which needs no code change.

**A confirmation link signs the user in (PKCE).** The client uses `flowType:
"pkce"` with `detectSessionInUrl: false`, and every auth email call passes
`emailRedirectTo: authRedirectUrl()` (this page without its hash). Without
that, Supabase falls back to the `Referer` header, which browsers cut down to
the origin, so a GitHub Pages project page came back to `<user>.github.io/`.
The address must match the dashboard's Redirect URLs (`…/cricket-lk/**`).
Supabase's `/verify` confirms the email, then redirects with `?code=…` (or
`?error=…`/`#error=…` for an expired or used link; links from before PKCE use
`#access_token=…`). **The router rewrites the hash on the first render,
before supabase-js loads**, so `boot.js` calls `takeAuthReturn()` first
(`parseAuthReturn`, pure and tested: it reads those, strips them from the URL
and keeps an app route) and passes the result to `initAuth(authReturn)`.
`finishAuthReturn` then exchanges the code. On success it lands on Account
with an "Email confirmed · You're signed in" card (`authNotice`, memory
only, `renderAuthNotice(view)`). A code that can't be exchanged means
"confirmed, now sign in": a different browser doesn't hold this sign-up's
PKCE verifier, and on iOS that includes the home-screen app vs Safari. An
error says the link didn't work.
Email templates live in `supabase/email-templates/` (pasted into the
dashboard by hand).

## Request emails (`supabase/021_request_emails.sql`)

Claim and merge requests (009) send email from Postgres: a new claim emails
every site admin (`admin_users`) and, as a heads-up, the admins of the
player's `origin_club_id` (they lose their edit right when it's approved); a
new merge emails the site admins; an approved claim or merge emails the
player who asked. Nobody is emailed about their own request, a site admin who
also runs that club gets one email, and only confirmed addresses are used.
Rejections send nothing. It's all triggers (`email_on_request` on both request
tables), so the app and `admin.html` didn't change, apart from "We'll email
you when it's approved" on the pending-claim/merge lines.
- **Sending**: `send_app_email` calls an email API with `pg_net` (async,
  after commit): Resend (needs a verified domain) or Brevo (a single verified
  sender is enough), picked by `app_settings.email_provider`. The API key is
  in **Vault** (`email_api_key`), never a table; `app_settings` (from
  address/name, `app_url` for links and the logo) has RLS with no policies.
  Setup steps are in the file's header.
- **It never breaks a request**: not set up, or the API call fails → the
  request is saved as usual and `email_log` (site admins can read it) says
  `skipped`/`error` and why. The provider's reply is in `net._http_response`.
- **No client can send or list addresses**: every helper is revoked from
  `anon`/`authenticated` (Supabase grants new functions to them by default).
  Keep that if you add one — `send_app_email` with the project's key would be
  an open relay.
- Templates follow `supabase/email-templates`' rules (`email_html`, the auth
  emails' look); only a player's / club's name is printed, escaped
  (`email_escape`), never a claim note or display name. Links: `admin.html#claims`
  / `#merges` for admins, `#/premier/players/<id>` for the player.
- Checked in PGlite with stub `auth`, `vault` and `net` schemas (23 checks:
  recipients, dedupe, escaping, both providers, approve/reject, a failing
  API, client access refused).

## Deleted matches stay deleted (`supabase/015_deleted_matches.sql`)

A match deleted in the cloud (the admin portal's Delete, the SQL editor, or a
club deleted with its matches) used to live on in the archive of the phone
that scored it — club lists merge that archive in, so it kept showing and
counting there, and an edit could upload it again. Now an `after delete`
trigger on `matches` records every deleted id in `deleted_matches` (id +
club, public read, no client writes), and a `before insert` trigger skips any
insert of a deleted id (a stale queued upload "succeeds" without bringing it
back). `fetchClubDetailFromServer` fetches the club's deleted ids
(`deletedMatchIds`; an error means 015 isn't run) and `fetchClubDetail` passes
a fresh server list to `forgetDeletedMatches` (state.js), which drops those
matches from the archive, the match log store, a guest tournament's
`matchIds` and the outbox. Only explicit tombstones remove anything: a club
match this device scored while signed out, which never reached the cloud, is
left alone. Club admins delete matches and tournaments through Recently
deleted (026, below), which goes through these same tombstones.

## Deleting club matches & tournaments: Recently deleted (`supabase/026_recently_deleted.sql`)

A club admin can delete a club **match** (its scorecard sheet, `renderMatchDetailModal`
→ `deleteMatchButtonHtml`) or a club **tournament** with its teams and every
match in it (the dashboard's Overview, `deleteTournamentButtonHtml`; 024 only
allowed an empty one, and 026 redefines its function). Neither is erased: it
waits in the club's **Recently deleted** (Admins screen, `renderRecentlyDeleted`)
for `TRASH_DAYS` (7), where any admin of the club can **Restore** it; then the
server purges it for good. UI in `js/ui/screens/recently-deleted.js`; cloud
calls in cloud.js.
- **Who:** `isClubAdmin` + `clubCanEdit` (not a player who only plays for the
  club, 020), from the club's own screens — never a tournament's public page,
  a profile or Premier (`canDeleteClubMatch`). Both actions are in the club
  write sets. The server checks the role again (`_club_admin`).
- **Asking:** the shared confirmation with `fields`: what goes ("comes off the
  club's matches … and everyone's stats, on every phone"), where to restore it
  and for how long, an optional reason (≤ 200, shown to the other admins), and
  **"delete" typed** before the button works. Restore asks too (no word).
- **A tournament with matches is guarded harder** (`supabase/027_guard_tournament_delete.sql`,
  on request): the sheet lists its matches (`tournamentMatchListHtml`), wants
  **its name typed** and a **required** reason (`tournamentDeleteFields`), and
  sends `_expected_matches` = the matches it showed (`tournamentCloudMatches`:
  the cloud's, not one only on this phone). The server refuses a missing count
  ("Reload the app" — an older app), a different count (a match synced from
  another phone since: "Open it again and check"), or no reason. An empty
  tournament needs none of it and sends no count, so it works on 026 alone.
  Don't run 026 again after 027 (it would put the unguarded version back).
- **Not yet** (`matchDeleteBlock` / `tournamentDeleteBlock`, pure, tested; the
  button is disabled with the reason under it): this phone still has an upload
  of it (or of a match in it) queued — the cloud doesn't have that version —
  or it's open here (on Result, edited from history, its super over, a match of
  the tournament being scored). Online-only (`needsInternet`), except a
  tournament never synced: dropping its queued ops is the whole delete (and
  there's nothing to restore, which its sheet says).
- **Server (026):** `club_trash` (RLS on, no policies: only the functions touch
  it; `payload` = the rows to put back, `summary` = what the list shows,
  `purge_after` = now + 7 days; cascades with its club). `delete_club_match(id,
  reason)` / `delete_club_tournament(id, reason)` move the rows there and delete
  them, so 015 tombstones the matches; both return `{ status, trashId,
  matchIds }` and a retry says `deleted` again. `club_trash_list(club)` (admins
  only; others get no rows) and `restore_club_trash(id)` (tombstones removed,
  rows put back; a match whose tournament is also in the bin must wait for it;
  a creator account deleted since → the restorer). `_purge_club_trash()` runs at
  the start of each of those (and by pg_cron if scheduled; see the file's
  header). 015's `matches_block_deleted` is redefined: an upload of a match in
  the bin (an edit synced late) **replaces the copy kept there**, and a new
  match for a tournament in the bin **joins that item** (tombstoned, restored
  with it) — both only for a club member uploading as themselves, since a
  skipped insert never reaches RLS. Audit log: `match_trash`,
  `tournament_trash`, `trash_restored`, `trash_purged` with ids, counts and the
  reason, never the rows (after 7 days the data is gone, apart from the weekly
  backups). Verified in PGlite on 001–025 (67 checks: who may delete/list/
  restore, late uploads, a non-member's upload, restore order, a deleted
  creator, purge, grants).
- **This phone:** a delete calls `dropDeletedMatchesHere` (archive via
  `forgetDeletedMatches`, read cache, `ui.club`, an open tournament), then the
  club reloads. `forgetDeletedMatches` keeps a club match's entry + kept log in
  IndexedDB (`deletedMatchStash`, its own database, not cleared on sign-out,
  dropped after `DELETED_STASH_DAYS`), and `fetchClubDetail` →
  `recoverRestoredMatches` puts it back when the match is in the cloud again,
  so a restored match is still editable on the phone that scored it.
- `fetchClubDetailFromServer` loads the list (`fetchClubTrashRows` →
  `club.trash`; `trash_unavailable` before 026, when Admins says to run it).
- The admin portal's Delete (011) is unchanged: immediate, platform admins.

## Renaming a player (`supabase/013_rename_player.sql`)

The profile's Edit sheet has a Name field for anyone who may manage the
profile (009's rule: platform admin, the claimant, or the adding club while
unclaimed — the sheet only opens for them, and `rename_player` re-checks
server-side). Because matches store **names** and are never rewritten, a
rename keeps the old name in `player_aliases` — the same mechanism merges use
— so the profile's stats (`playerCareer([name, ...aliases])`) and
`add_player_to_club`'s alias lookup keep finding this player. Renaming back to
a former name removes that alias; a case/spacing-only change adds none. The
RPC refuses a name held by another player or used as another player's alias
(every name lookup picks one player per name), updates the `{id, name}`
snapshots in `tournament_teams`, and writes `player_rename` to
`admin_audit_log`. Client: `normalizePlayerName`/`playerNameError` (pure,
tested, 1–24 chars), `renamePlayer`, `applyPlayerRename`; the rename runs
before the other saves in `handlePlayerProfileSubmit`. Online-only, like the
other profile edits. Matches keep the name they were scored with; with player
ids (above) the leaderboards show them as one player under the current name
wherever the match has the id (or can be linked to it). A match in progress
keeps the name it started with.

## Club tournament teams (`supabase/012_tournament_teams.sql`)

A club tournament (usually the club split into two sides for a day) can
hold saved teams: `tournament_teams` rows (name + `players` jsonb of
`[{id, name}]` roster snapshots), **members-only** via RLS on a denormalized
`club_id` that the policies check matches `tournaments.organizer_club_id`
(the tournament row itself is public; team lists reveal roster membership,
which isn't). Managed from the tournament dashboard as colored team cards
(`team-c0..3`, position-based like Home's badges) plus a tap-to-pick team
builder (`renderTournamentTeamForm`: picks, name and search live in
`ui.tournamentTeamEdit`; search filters in the DOM only; picking someone on
another team shows "move", asks first (`askMoveBuilderPlayer` → shared
confirmation sheet) and `handleTournamentTeamSubmit` saves the donor team
first). With no teams yet, "Split the roster into 2 random teams"
(`quickSplitTeams`) creates two. Match setup picks teams from two tile columns
(picking the other side's team swaps the sides). (`renderTournamentTeams`,
`ui.tournamentTeamEdit`; the builder is a bottom sheet,
`renderTournamentTeamModal`, and closing it with unsaved changes asks
first; delete — from a card or the sheet — goes through
`askDeleteTournamentTeam`); a
player can be on only one team per tournament (client-side check on save);
names are unique per tournament (index). With 2+ teams, tournament match
setup swaps the typed name boxes for two team selects and stores
`match.squads = { A: [names], B: [names] }`. `playerTeamInMatch` checks squads
*before* usage, so the side-conflict rule fires before a squad player has
even batted; a name in neither squad (a late sub) falls back to usage.
**Guest matches get squads too** (`guestTeamSquad`, ENGINE, tested): a
guest tournament match takes both saved teams' `playerIds`, and guest match
setup does the same when a typed team name matches a saved guest team
(case-insensitive; the other side may be `[]`). So side-scoped suggestions,
the side-conflict check and ⋯ → Switch players work the same as in a club
match; the sheet just hides the club/guest choice (`!match.clubId`). A side
whose squad is empty falls back to the normal suggestion list in `pickPool`.
Squads also scope the in-match search-select options to each side (see "In-match
name boxes are a search-select" above).
**Adding people who aren't on the roster.** The builder's search box doubles
as an "add" box (`renderBuilderAddCard`): its one button
(`askAddBuilderPlayer`) asks in the shared confirmation sheet, with a required
choice, whether the name is a new club player or a guest. **New club player** goes through
`addPlayerToClub` (roster + platform, same RPC as the Players screen) and is
picked by its real id; **Guest** is stored only inside that team's
`players` jsonb as `{ id: guestPlayerKey(name), name, guest: true }` — a
synthetic `guest:<lower name>` id, never a `players` row, so no migration was
needed. A typed name that matches the roster picks the roster player
instead. Match setup copies the guests' names to `match.guestNames` (carried
by `restartMatch`), Switch players can add a guest too, and
`registerMatchPlayer` returns early for any `isGuestInMatch` name — so a
guest is never added to the club roster or the global players list, only
to the scorecard. Anything that reads `tournament_teams.players[].id` must
allow for that synthetic id (don't treat it as a `players.id`). Guests still
appear by name in that match's scorecard, and so in name-based leaderboards.
`syncMatchToCloud` strips `squads` from the public `matches.data` blob. Played
matches keep their own names, so editing/deleting a team never changes
history or standings (which still group by name). If 012 isn't run, the
dashboard shows a "run 012" hint (`teams_unavailable`) and setup falls back
to typed names.

**Visiting teams** (`supabase/018_visiting_teams.sql`: `tournament_teams.visiting`).
A club tournament can host visitors: Teams tab → **＋ Visiting team**, or the
builder's **Club side / Visiting team** tiles (`teamKind`, `edit.visiting`,
part of `teamEditDirty`). A visiting team's own players are guests (the same
`guest:<name>` entries), typed straight in with no club-or-guest question
(`addBuilderVisitors`: Enter or the add button, several at once with commas,
the box keeps focus); a roster name is that club player **lent** (a plain
`{ id, name }` entry, tagged `club` on the card, the builder and Switch
players); someone on another team is left for the list's "move". Saving a
donor team passes its own `visiting` along, so lending never flips a team's
kind. Match setup copies the visiting teams' side keys to
`match.visitingSides` (carried by `restartMatch`); `isVisitingSide(match,
key)` (ENGINE, tested) is true for those and for a friendly's team B.
`registerMatchPlayer` stores nothing for a club player (on either side) or for
a name typed on a visiting tournament side that isn't in its squad (a guest);
a friendly's visitors still go to the global table. `lendOnlySide` (a visiting
side with no squad: a friendly's visitors) makes the pick sheets list the club
roster as **Lend a club player** and skips `confirmUnlisted`; a visiting side
with a squad still asks, saying they'll play as visitors. Before 018 is run:
teams load without the column (`visiting_unavailable`, every team a club
side), a club side saves without it, and a visiting team can't be saved
(`VISITING_NEEDS_018`, also shown in the builder).

## Ownership, claiming & merging (`supabase/009_ownership_claims_merges.sql`)

**Who may manage (edit) a player profile** — one rule, in
`can_see_player_contact(_player_id)`, which the contact/NIC reads
(`get_player_profile`) and every edit RPC all go through, so visibility and
editability can't drift apart (the client just renders `can_see_contact`):

1. a platform admin, or
2. the player who **claimed** it (`players.claimed_by`), or
3. **only while the profile is unclaimed**, a member of the club that first
   added the player (`players.origin_club_id`, stamped by `add_player_to_club`
   when it *creates* the row, and by `ensure_global_player(_name, _club_id)`
   for a friendly's visitors).

Adding an already-existing platform player to a roster (`created: false`)
gives **no** edit rights, and the club's edit right **ends the moment the
player claims the profile** — a deliberate reading of "players have to claim
the profile and edit"; if you'd rather clubs keep editing after a claim, that's
the one clause to change in the SQL function. The client shows a message when a
roster add didn't create a new player and doesn't send the typed details.

**One person, one claimed profile.** `players_one_claim_per_user` is a partial
unique index on `claimed_by`; `request_claim` refuses if you already own a
profile ("request a merge instead"), if the player is claimed, or if you
already have a claim pending. Claims are no longer inserted directly
(the old insert policy is dropped) — always `request_claim` → admin
`approve_claim`/`reject_claim`. The client wraps these in `ownershipRpc`
(friendly "run 009" error if the function is missing) and learns who the viewer
already is from `fetchMyPlayerIdentity()` → `ui.identity`
(`{ myPlayer, pendingClaim, pendingMerges }`), which `renderOwnershipBlock`
turns into the right action: "This is me — claim" (no claim yet), "request
merge" (already own one), or just a status line. Profile-only: the Premier list
shows Claimed/Unclaimed and the admin queues, not per-row claim buttons.

**Merging duplicates.** If a second profile is also you, `request_merge(from)`
asks to fold it into the profile you own; `approve_merge` (admin only) keeps the
**survivor's id**, adds the merged name (and its own aliases) to
`player_aliases` (public read, unique on `lower(alias)`), moves roster rows,
fills only the survivor's *blank* fields from the duplicate (keeper is OR-ed),
marks the request approved, and deletes the duplicate row. Only an *unclaimed*
profile can be merged away. Because matches store **names**, stats survive the
merge by name-folding: the profile loads `player_aliases` and passes
`[name, ...aliases]` to `playerCareer` (`mergeCareers` sums counts, keeps the
best single innings/figures and re-derives averages from the combined totals).
`add_player_to_club` resolves a typed old name through the alias table to the
survivor. Leaderboards fold a merged name in wherever the match has (or links
to) the survivor's id; an unlinked old spelling still shows on its own line. A
match with both names counts once. `merge_requests.
from_player_id` deliberately has no FK (the row is deleted on approval); the
`into_player_id` FK cascades.

**Verifying SQL changes:** the logic lives in Postgres, so it's worth running
it for real — a throwaway `postgres:16-alpine` with a stub `auth` schema
(`auth.users(id, email, raw_user_meta_data)`, `auth.uid()` reading a session
setting, `authenticated`/`anon` roles) applies 001–009 cleanly, and you can
impersonate users with `set role authenticated` to check the rules above
(remember the base `players` table is RLS-hidden from ordinary users, so
capture ids as superuser first). The 009 scenarios (46 checks: manage rule per
actor, claimed-club lockout, one-claim-per-user, direct-write blocks, merge
alias/roster/blank-fill/deletion, alias resolution, no contact leak) all passed
this way.

## Players who aren't club members (`supabase/019_player_matches.sql`)

Someone who plays for a club but didn't create it and wasn't invited as an
admin has no club screens until they claim their profile (then 020 shows the
club read only, see the next section). They get to their own
profile, stats and matches through public screens instead, and **everything
there is view only** for them: Edit profile shows only to those who may manage
it (009's rule: once they've claimed it, that's them), Remove from club only to
members, and a scorecard opened from a profile never offers Edit match.
- **Account → Player profile** (`renderMyPlayerCard`, home-account.js; its
  `ui.identity` is loaded by `render()` and reset on every `go-account`, so an
  approved claim shows up): a row per profile — the claimed one (tagged, with
  its merged names: `fetchMyPlayerIdentity` adds `myPlayer.aliases`), each
  merge still waiting, or the claim waiting (named: `pendingClaim.name`,
  `pendingMerges[].name`) — then **My stats & matches** (`open-my-profile`,
  `ui.profile.from = "account"` so its back bar says Account); or **Find my
  profile** (`find-my-profile` → Premier → Players). Hidden without a cloud
  client; offline it says it needs internet.
- **Unclaim / withdraw** (`supabase/023_unclaim_profile.sql`): the player's
  own way out, no admin needed. **Unclaim this profile** (Account and the
  profile's Ownership box, `askUnclaimProfile`, premier.js) →
  `release_my_claim(_remove_contact)`: the profile goes back to unclaimed (the
  adding club manages it again, 020's read-only clubs go), the confirmation's
  required pick says whether the contact no & NIC are cleared first (default:
  cleared, so the club isn't handed what the player gave when claiming), and
  their pending merges into it are deleted; aliases stay. **Withdraw** on a
  waiting claim or merge (`askWithdrawRequest`) → `withdraw_my_request(kind,
  id)`, which deletes the caller's own *pending* row. Both are logged to
  `admin_audit_log`; `refreshAfterOwnershipChange` reloads the identity, the
  open profile and `ui.myClubs`. One person still holds one claimed profile.
- **Premier → Players** is searchable (`[data-premier-search]`,
  `ui.premierPlayerQuery`, `premierPlayerRowsHtml`: word starts via
  `nameSearchHit` over each player's `searchKey` — name, nickname, `#jersey` —
  computed once in `fetchAllPublicPlayers`). The input listener refills the
  rows without a `render()`; at most `PREMIER_LIST_MAX` (100) rows show, with
  "Showing 100 of N". **The list is fetched a page at a time**
  (`fetchAllPublicPlayers`, `PLAYER_PAGE` = 1000, `count: "exact"` on the first
  page): one select stops at the server's row limit (1,000 on Supabase by
  default), which used to drop everyone past it.
- **Share profile link** (every profile, `askSharePlayerLink`, shared
  confirmation sheet): `#/premier/players/<id>` (`playerProfileUrl`), which
  anyone can open, signed in or not; for an unclaimed profile it says to send
  it to the player to claim. Share sheet or copy via `shareOrCopyLink` /
  `canShareLinks` (club-tournaments.js), shared with the tournament link.
- **Sign in to claim** (the signed-out Ownership box) remembers the profile in
  `ui.afterSignIn`; `completeSignIn` opens it again instead of Account. Memory
  only: a sign-up that waits for an email confirmation link lands on Account,
  where Find my profile is.
- The profile's club tier and Matches tab use 019 (see "Player profiles");
  019 is a plain SECURITY INVOKER function over tables that are already public
  read, granted to anon + authenticated. Checked in PGlite (WASM Postgres)
  against stub tables with RLS, as `anon` and `authenticated`: batting/bowling/
  fielding/alias hits in any case, newest first, club names, no "no names"
  match, no near-name false hits, malformed match rows skipped, base `players`
  still unreadable.

## Claimed players see their clubs, read only (`supabase/020_club_players_view.sql`)

A player whose **claimed** profile (an admin approved the claim, 009) is on a
club's roster sees that club like a member does, but can't change anything.
- **Server:** `is_club_player(club)` (SECURITY DEFINER: the caller's claimed
  profile is on that club's roster) adds permissive **SELECT-only** policies on
  `club_rosters`, `club_presets` and `tournament_teams`. Every write policy
  still checks `is_club_member`, so nothing a player sends is accepted;
  `club_members` and `club_invites` stay members-only. `my_player_clubs()`
  lists the clubs the caller plays for and isn't a member of. Releasing the
  claim (admin portal) takes the access away. Checked in PGlite as a player,
  a stranger, a member and anon (reads, every write refused, members unchanged).
- **Client:** `fetchMyClubs` adds those clubs to `ui.myClubs` with
  `role: "player"` (020 not run → none). **`clubCanEdit(clubId)`** (clubs.js)
  is false for that role (and true for a club not in the list, so a member's
  buttons never go missing while it loads); `isClubAdmin` is already false.
  Read only means: Home acting as the club leads with Stats ("You play for
  KICC: view only"), Players and the club's tournaments, with no match /
  tournament tiles, Presets or Admins (side menu too); Players has no + or ✕
  (and the profile no Remove from club); a club tournament has no Start match,
  Enter result, End/Reopen, or team editing (`renderTournamentTeams(t,
  canEdit)`, `tournamentContext().readOnly`); the public page's Manage reads
  "Open in club". My clubs labels it "player · view only". As a backstop the
  click handler refuses `CLUB_WRITE_ACTIONS` / `CLUB_TOURNAMENT_WRITE_ACTIONS`
  on such a club (`clubWriteRefused`, `screenClubId`), and `render()` sends
  club match setup, club tournament setup and club Presets back Home. Club
  screens load `ui.myClubs` when it's missing (a reload straight onto one), so
  the role is known. **A new club write control** must check `clubCanEdit`
  and its action belongs in `CLUB_WRITE_ACTIONS`.

## Launch splash

`#splash` is static HTML in `index.html` (icon, wordmark, an indeterminate
loading bar, "by Erantha Welikala" footer), so it paints before any script
runs. `boot.js` fades it out once the app is ready — first render done and
`initAuth()` settled (the sign-in restored) — after at least ~0.9s and at most
3s, so a slow network never holds the scorer back. A tap skips it; it never
appears in print. The loading bar's `infinite` animation is fine: the element
is removed with the splash, it's never an idle control. The OS splash of an installed app
comes from the manifest (icon, name, background) and can't carry text, so it
shows first and this one follows.

## Install prompt (phones only)

A static `#install-banner` (outside `#app`, DOM-only, never through
`render()`; the `INSTALL PROMPT` block at the end of the script) asks phone
visitors to install. **A page can't install itself or launch an installed
PWA**, so this is as far as it goes:
- Android/Chromium: `beforeinstallprompt` is held (`preventDefault`) and
  `prompt()` runs only from the banner's Install button (needs a user tap).
  Chrome fires it only after a tap and ~30s on the page (its engagement
  rule), so a browser with the API (`promptApi`) waits up to 45s for it
  rather than showing menu steps that a ✕ would turn into a week's snooze
  of the real button. If it never fires, `getInstalledRelatedApps()` (manifest
  `related_applications` webapp entry) or the `cricket.lk.installed` flag
  (set whenever the app runs standalone) shows "open it from your home
  screen" instead.
- Every other browser has no install API (Firefox, Opera, Samsung Internet
  without the event, Edge, any iOS browser, in-app webviews like
  WhatsApp/Instagram): after 3s with no event and no detected install,
  `manualInstallHint()` shows that browser's own menu path by user agent,
  or "open in Chrome/Safari first" for in-app browsers. Keep the in-app
  check first — webview UAs also contain "Chrome".
- iOS: always the manual hint (Share → Add to Home Screen).
  Home-screen apps on iOS don't share storage with Safari, so the flag
  can't be read there — and a match scored in Safari won't be in the app.
Hidden when standalone, on desktop, on the live scoring screen
(`body.live-scoring`) and in print; ✕ or declining snoozes it for 7 days.

## Tutorial page (`tutorial.html`)

A standalone, dependency-free guide (its own inline styles, light/dark),
ordered easy → advanced in nine chapters, with phone screenshots in
`tutorial/img/`. Reached from the side menu's "How to use"
(`open-tutorial`, a plain navigation — it's a page, not a screen; "Open the
app" goes back). Not in `sw.js`' cache list, like `admin.html`. The
screenshots come from `scripts/tutorial/cap1–3.js` (Playwright against a
local server, Supabase blocked, club/Premier screens drawn from sample data
injected into the page — see the header of `cap-lib.js`). Every `shot()`
finishes the one-shot animations first (`animations: 'disabled'`), and
`freezeMoment(kind, label, sub, ms)` paints a live-moment stinger frozen
mid-animation without recording a ball (`08b-big-moment`, shot with
`{ animations: 'allow' }`). **When a screen it
shows changes, re-run the matching script and update the page text**; delete
any image the page no longer references (the scripts also write a few the
page doesn't use, e.g. `01-splash`, `16-scorecard`, `40-sign-in`). Run the
scripts one at a time: in parallel, `python3 -m http.server` drops script
requests and a shot catches a half-loaded page.

## Deployment

See README.md — static hosting, any provider, HTTPS required for the
service worker. No secrets: the Supabase anon/public key embedded for
cloud features is meant to be public (all access control is enforced
server-side by Postgres Row Level Security policies, not by keeping
that key secret) — don't confuse it with a service-role key, which must
never appear in this client-side file. Still no environment variables
and no application server of our own — Supabase is a hosted backend we
call directly from the client, not a backend we run.

## Guest edition: the Android app (`mobile/`)

The app on Google Play and the Samsung Galaxy Store is **only the guest part**
of this web app, kept apart in `mobile/` (its own `package.json`, Capacitor 8
Android project, README and store texts). It is built *from* this code, never
a fork: `mobile/scripts/build-web.mjs` copies whatever `index.html` loads into
`mobile/www/`, so a new `<script src>` needs nothing there. In the copy it
sets `window.CRICKET_LK_EDITION = "guest"` before the scripts, blanks the
Supabase URL/key in `js/cloud.js`, adds `mobile/web/native-bridge.js`, and
leaves out the manifest, the service worker and `js/install-prompt.js`. The
APK has no permissions at all, not even INTERNET.

**`GUEST_EDITION`** (`var`, `js/cloud.js`) is that flag; the website never
sets it, so nothing changes there. With it: `initAuth` returns at once (no
client), `GUEST_EDITION_VIEWS` (router.js, next to `ROUTES`) is the only set
of views — `parseRoute` sends every other route to Home and `render()` resets
any other `state.view` (and `activeClubId`) — and the entry points are
hidden: the top bar's Sign in / 👤, the side menu's Premier, How to use and
Account, Home's "Acting as" switcher. The guest Teams/Players notes drop the
word "Guest" (there's no other role). Tested in `test.js` (a second jsdom
page with the flag set). **Adding a screen:** a cloud screen needs nothing (it
isn't in `GUEST_EDITION_VIEWS`); a new entry point to one on a guest screen
must check `GUEST_EDITION`; a new guest screen must be added to
`GUEST_EDITION_VIEWS` or the app can't reach it.

**Android's WebView lacks some web APIs the app uses**, and
`native-bridge.js` fills them in from native code (`CricketNativePlugin.java`)
so the app's own code paths are the same as on the web: `navigator.share` /
`canShare` with image files (the share sheet), an `<a download>` of a
blob (Save image → Pictures/Cricket.lk; before Android 10, the share sheet),
`window.print()` (Export PDF → Android's print dialog, which prints the page
with the `@media print` rules, named after `document.title`), any other
`<a download>` (a backup, a CSV) → the share sheet, and the system
bar icons following `meta[name=theme-color]`. If the app starts relying on
another browser API, check it works in a WebView or add it there.
`MainActivity` sends the hardware back button to the page's history (Capacitor
alone would close the app from any screen), so back works through the
router's rules as in Chrome. That includes a known quirk that isn't specific
to the app: after a finished match, Home sits on top of the earlier Home entry,
so the first back at Home stays put and the second leaves.
The store screenshots and feature graphic (`mobile/store/`) come from
`mobile/scripts/store-graphics.mjs`: the guest build in Chrome at phone size,
sample data scored through the logged engine calls (made-up names, never real
players). Re-run it (`npm run store-graphics` in `mobile/`) when a screen they
show changes, like the tutorial shots.

## Email worker (`worker/`, `supabase/022_email_worker.sql`)

The database's own emails (claim/merge requests, 021) can go through **our
own Cloudflare Worker on the free plan** instead of Resend or Brevo: it sends
through a Gmail account's SMTP with an app password, so no domain is needed
(Gmail allows ~500/day). It's the only server-side code we deploy, and it
holds no data. 022 adds `email_provider = 'worker'` to `send_app_email`
(021's body plus that branch: keep the two in step), posting Resend's request
shape with `email_api_key` (Vault) as a Bearer token to `email_worker_url`
(must be `https://`, else the email is skipped and logged).
- `src/handler.js`: `POST /emails` only. The token must be ≥32 chars
  (constant-time compare), one recipient, no CR/LF in subject or address,
  size caps, per-IP `SEND_LIMIT`. **The From address is always `SMTP_USER`**;
  only the display name is read from the request (`cleanDisplayName`).
- `src/smtp.js`: a dependency-free SMTP client over `cloudflare:sockets`
  (implicit TLS on 465, AUTH PLAIN, multipart/alternative, base64 bodies,
  RFC 2047 headers, dot-stuffing, 20s timeout). `connect` is injected so
  `npm test` (Node, fake server in `test/fake-smtp.js`) covers the whole
  SMTP conversation. Errors never include the credentials.
- Secrets (`wrangler secret put`): `SMTP_USER`, `SMTP_PASS`,
  `EMAIL_WORKER_TOKEN`; never in `wrangler.toml` or the repo (`.dev.vars` is
  gitignored). Logs carry an id and error code only, never an address.
- Supabase's own auth emails don't use it: they go through the dashboard's
  SMTP settings.

## Platform admin portal (`admin.html`, `supabase/011_admin_portal.sql`)

A **separate page**, not a screen in `index.html`: desktop-first, online-only,
for **platform** admins (`admin_users`) — club admins keep managing their clubs
in the scorer. Same origin and supabase-js' default localStorage key as the
scorer, so one sign-in covers both (and signing out of either signs out both).
Reached from Account's "Open admin portal" (shown when `isAdmin`) or directly
at `/admin.html`. It isn't in `sw.js`' cache list on purpose: offline, a
navigation falls back to `index.html`, which is fine since the portal is useless
without the database.

**The security boundary is Postgres, never the page.** Every private read is
either RLS that already allows admins (`players` base table incl. phone/NIC,
`claim_requests`, `merge_requests`, `admin_audit_log`) or an admin-only
SECURITY DEFINER RPC from 011 that starts with `if not public.is_admin()`.
The page's `admin_users` check only picks which screen to show. If you add an
admin feature, add an RPC that checks `is_admin()` and calls `admin_log(...)` —
don't add a broad RLS policy for admins on a new table.

Sections: Overview (counts), Claim requests, Merge requests, Unlinked names
(supabase/025: names no player could be tied to, with who they could be — tie
one to a player with a reason), and the rest below. Claims and merges show each
profile side by side with a match record (by id, and unlinked names by name +
aliases), and auto-flags: claimant already owns a profile, contact number
match/mismatch, different NICs, and **both in the same scorecard** — usually
two different people. Players (search, edit contact/NIC via 007's
`update_player_profile`, release a claim, direct merge, delete unclaimed),
Clubs (+ members), Matches (delete), Users & admins (grant/revoke platform
admin; you can't remove yourself), Audit log.

011 details worth knowing:
- `admin_audit_log` is append-only (admin read, no write policies). Claim/merge
  reviews are logged by triggers on the request tables, so 009's approve/reject
  RPCs didn't need changing for that. Deletes store the deleted row in
  `detail` (a match row can be restored by hand; a player row keeps phone/NIC
  but not the photo — the log is admin-only, but it is PII retention).
- The merge body now lives in one internal function, `merge_player_rows`
  (not executable by clients); `approve_merge` is redefined to call it and
  `admin_merge_players` (direct admin merge, reason required) reuses it. It
  also blank-fills 010's `nickname`/`jersey_no`, which 009's version predated.
  Only an unclaimed profile can be merged away or deleted.
- Destructive actions require a reason (stored in the log); delete-player
  and delete-match also need a typed confirmation in the UI.

The portal's stats (`careerFor` in admin.html) are a review aid that walks
every match row client-side (paged, cached per visit). It uses the same
name matching as `playerCareer` but no MVP points; if the match count grows
large, move it to an RPC over `matches.data` rather than fetching more.
All 011 rules were checked against a throwaway Postgres (see "Verifying SQL
changes"); the page was driven in Playwright against a mocked client.
