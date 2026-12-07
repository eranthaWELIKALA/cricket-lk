/* Cricket.lk — match: opening/new batsman/new bowler/match options/wicket sheets.
   Classic script, loaded in order by index.html; all files share one global scope (see CLAUDE.md "Code layout"). */
/* --- opening / new-batsman / new-bowler modals --- */
/* The pick and wicket sheets cover the scoreboard, so the live card's score
   tiles (renderScoreBento, plus the batting team) sit in a banner at the top
   of the scrim, above the sheet: a .modal-backdrop.with-score. */
function renderSheetScore(match, inn){
  return `<div class="sheet-score-banner" aria-label="Current score">${renderScoreBento(match, inn, teamName(match, inn.battingTeam))}</div>`;
}
/* Openers and the first bowler: three slot tiles on top (On strike, Other
   end, Bowler) and under them the whole list for the slot being filled --
   that side's players as one-tap rows, shown straight away, so nothing has to
   be typed (no keyboard). A tapped row fills that slot and moves on to the
   next empty one; tap a slot to change it. The search box above the list
   narrows it (from the start of a name's words) or takes a name that isn't
   listed (Use). The picks live in ui.opening ({ key, striker, nonStriker,
   bowler, slot }, for this innings only: openingState); the form's hidden
   fields carry them to handleOpeningSubmit, which checks it all. */
const OPENING_SLOTS = [["striker", "On strike"], ["nonStriker", "Other end"], ["bowler", "Bowler"]];
function openingState(match){
  const key = `${match.innings.length}:${currentInnings(match).battingTeam}`;
  return ui.opening && ui.opening.key === key ? ui.opening : { key, striker: "", nonStriker: "", bowler: "", slot: "striker" };
}
// The players a slot can take: its side, minus anyone in the other two slots.
// `others`: the rest of the roster / guest list (pickPoolOthers), not the squad.
function openingChoices(match, o, slot, others){
  const inn = currentInnings(match);
  const taken = OPENING_SLOTS.filter(([k]) => k !== slot).map(([k]) => (o[k] || "").toLowerCase()).filter(Boolean);
  const team = slot === "bowler" ? inn.bowlingTeam : inn.battingTeam;
  return pickCandidates(match, others ? pickPoolOthers(team) : pickPool(team), slot === "bowler" ? "bowler" : "batter")
    .filter(n => !taken.includes(n.toLowerCase()));
}
function setOpeningPick(name){
  const m = state.match;
  if (!m || m.status !== "opening" || !name) return;
  const o = ui.opening = Object.assign({}, openingState(m));
  if (!o.slot) return;
  o[o.slot] = name;
  // on to the first slot still empty (openers first, then the bowler), else done
  const next = OPENING_SLOTS.map(([k]) => k).find(k => !o[k]);
  o.slot = next || null;
  const box = document.querySelector("#opening-form [data-pick-filter]");
  if (box) box.value = "";   // a fresh list for the next slot
  render();
  // the next slot's list starts at the top, under the tiles
  const sheet = document.querySelector('#modal-root [data-keep-scroll="opening"]');
  if (sheet) sheet.scrollTop = 0;
}
function setOpeningSlot(slot){
  const m = state.match;
  if (!m || m.status !== "opening" || !OPENING_SLOTS.some(([k]) => k === slot)) return;
  ui.opening = Object.assign({}, openingState(m), { slot });
  const box = document.querySelector("#opening-form [data-pick-filter]");
  if (box) box.value = "";
  render();
}
function useOpeningTyped(){
  const box = document.querySelector("#opening-form [data-pick-filter]");
  const name = box ? resolveTypedName(box.value) : "";
  if (!name){ if (box) box.focus(); return; }
  setOpeningPick(name);
}
function renderOpeningModal(match){
  const inn = currentInnings(match);
  const o = openingState(match);
  const slot = o.slot;
  const ready = OPENING_SLOTS.every(([k]) => o[k]);
  const sideName = escapeHtml(teamName(match, slot === "bowler" ? inn.bowlingTeam : inn.battingTeam));
  const names = slot ? openingChoices(match, o, slot) : [];
  const others = slot ? openingChoices(match, o, slot, true) : [];
  const rows = list => `<div class="bowler-pick-list">${list.map(n => pickRowHtml(n, "opening-pick", null, (o[slot] || "").toLowerCase() === n.toLowerCase())).join("")}</div>`;
  const tile = ([k, label]) => `
    <button type="button" data-action="opening-slot" data-slot="${k}" class="end-tile opening-slot${slot === k ? " active" : ""}${o[k] ? " filled" : ""}" aria-pressed="${slot === k}">
      <span class="role">${label}</span><span class="n">${o[k] ? escapeHtml(o[k]) : slot === k ? "Pick below ↓" : "Tap to pick"}</span>
    </button>`;
  return `
    <div class="modal-backdrop${inn.target != null ? " with-score" : ""}">
      ${inn.target != null ? renderSheetScore(match, inn) : ""}
      <div class="modal" data-keep-scroll="opening">
        <h2>${match.superOverOf ? `${escapeHtml(capitalize(superOverName(match.superOverOf.n)))} · ` : ""}${escapeHtml(teamName(match, inn.battingTeam))} — opening players</h2>
        <form id="opening-form">
          <div class="form-error"></div>
          <div class="section-label">Openers</div>
          <div class="end-picker opening-slots">${tile(OPENING_SLOTS[0])}${tile(OPENING_SLOTS[1])}</div>
          <div class="section-label">${escapeHtml(teamName(match, inn.bowlingTeam))} · opening bowler</div>
          <div class="opening-slots solo">${tile(OPENING_SLOTS[2])}</div>
          ${OPENING_SLOTS.map(([k]) => `<input type="hidden" name="${k}" value="${escapeHtml(o[k] || "")}">`).join("")}
          ${slot ? `
            <div class="opening-list">
              <div class="section-label">${slot === "bowler" ? "Who bowls the first over?" : slot === "striker" ? "Who's on strike?" : "Who's at the other end?"} · ${sideName}</div>
              ${renderPickSearch("Use", "opening-use")}
              ${names.length ? rows(names) : others.length || o[slot] ? "" : `<p class="hint">No players listed: type a name above.</p>`}
              ${others.length ? `<div class="section-label">${othersSectionLabel(slot === "bowler" ? inn.bowlingTeam : inn.battingTeam)}</div>${rows(others)}` : ""}
            </div>` : ""}
          ${match.innings.length === 1 ? `<button type="button" data-action="swap-toss" class="link-btn">Wrong toss? ${escapeHtml(teamName(match, inn.bowlingTeam))} bats first instead</button>` : ""}
          <button type="button" data-action="open-catch-up" class="link-btn">Already under way? Enter the score so far</button>
          <button type="button" data-action="open-match-menu" class="link-btn">Match options</button>
          <div class="sheet-actions">
            ${state.snapshots.length ? `<button type="button" data-action="undo" class="undo-chip">UNDO</button>` : ""}
            <button type="submit" class="primary" ${ready ? "" : "disabled"}>Start innings</button>
          </div>
        </form>
      </div>
    </div>
  `;
}

/* Forfeit goes through the shared confirmation sheet, with the two teams as
   `choices`: picking a team and confirming are two separate taps. Result's
   Undo forfeit walks it back; later, Change the forfeit (askChangeForfeit)
   takes it back or names the other side. */
function askForfeit(){
  const m = state.match;
  if (!m || m.status === "complete") return;
  ui.matchMenu = null;
  const cur = currentInnings(m);
  const order = cur.battingTeam === "A" ? ["A", "B"] : ["B", "A"];
  askConfirm({
    title: "Forfeit this match?", icon: "🚩",
    body: `<p>The match ends now at <b class="n">${cur.runs}-${cur.wickets} (${oversDisplay(cur.legalBalls, cur.ballsPerOver)})</b> and the other team wins. No margin is worked out; net run rate counts the overs played so far.</p><p><b>Which team forfeits?</b></p>`,
    choices: order.map(key => ({ value: key, label: teamName(m, key), sub: forfeitTeamLine(m, key) })),
    confirmLabel: "End match",
    onConfirm: team => {
      pushSnapshot();
      forfeitMatch(state.match, team);
      maybeArchiveCompletedMatch(state.match);
      save();
    }
  });
}

/* "Batting"/"Bowling" here means "currently" or "next" -- at the break,
   the team that just finished batting reads as "Bowling" (their role in
   the innings about to start), and the team yet to bat at all reads as
   "Yet to bat", covering every point forfeitMatch can fire from (see
   CLAUDE.md's "Forfeiting a match"). */
function forfeitTeamLine(match, teamKey){
  const inn = match.innings.find(i => i.battingTeam === teamKey);
  if (!inn) return "Yet to bat";
  const scoreStr = `${inn.runs}-${inn.wickets}`;
  if (inn === currentInnings(match) && !inn.complete) return `Batting · ${scoreStr}`;
  const allOut = inn.complete && inn.completeReason === "allout";
  return `Bowling · ${scoreStr}${allOut ? " all out" : ""}`;
}

/* A forfeit put right later: Result's "Change the forfeit" (a forfeited
   match on screen, also one opened from match history). Two choices, like
   End innings' forfeit question: nobody forfeited after all -- the match goes
   back to where it stopped and scoring carries on (like reopening an innings:
   match history keeps the forfeit until it finishes again, `reopenedFrom`) --
   or the other side forfeited, and only the result changes (applied like a
   ball edit: the archive entry is replaced in place, player of the match
   worked out again). changeForfeit (ENGINE) does it on a copy; snapshotted,
   so Undo walks it back. */
function askChangeForfeit(){
  const m = state.match;
  if (!m || !m.forfeited || !ballEditAllowed(m)) return;
  const other = m.forfeitedBy === "A" ? "B" : "A";
  const back = changeForfeit(m, null).match;
  const cur = currentInnings(back);
  const bat = teamName(back, cur.battingTeam), bowl = teamName(back, cur.bowlingTeam);
  const where = back.status === "live" ? `${bat} bat on from ${inningsScoreText(cur)}`
    : back.status === "innings_break" ? `Innings break: ${bowl} need ${cur.runs + 1} to win`
    : back.status === "opening" ? (cur.target != null ? `${bat} start the chase, needing ${cur.target}` : `${bat} start batting`)
    : back.result || "";
  askConfirm({
    title: "Change the forfeit?", icon: "🚩", tone: "primary",
    body: `<p>Now: <b>${escapeHtml(m.result || "")}</b></p><p><b>Who forfeited?</b></p>`
      + `${m.archivedId ? `<p class="hint">If nobody did, match history keeps the forfeit until the match finishes again.</p>` : ""}`
      + `<p class="hint">Undo puts it back the way it was.</p>`,
    choices: [
      { value: "none", label: "Nobody: carry on the match", sub: where },
      { value: other, label: `${teamName(m, other)} forfeited`, sub: `${teamName(m, m.forfeitedBy)} win` }
    ],
    confirmLabel: choice => choice === other ? "Change result" : "Carry on the match",
    onConfirm: choice => {
      const res = changeForfeit(state.match, choice === "none" ? null : choice);
      if (res.error) return { error: res.error };
      const next = res.match;
      if (next.status === "complete"){ applyBallEdit(m, next); return; }
      pushSnapshot();
      if (m.archivedId){ next.reopenedFrom = m.archivedId; delete next.archivedId; }
      state.match = next;
      ui.pickDismissed = null; ui.liveScorecard = false; ui.showFullScorecard = false; ui.pendingExtra = null; resetWicketUi();
      save();
    }
  });
}

/* Live screen + new-batsman/new-bowler sheets: close the innings by hand
   when there's no overs or players limit (see canEndInningsByHand). Asks
   first (handleEndInnings) -- in the 2nd innings this ends the match. */
function renderEndInningsButton(match, inn, inline, force){
  if (!canEndInningsByHand(inn) && !(force && !inn.complete)) return "";
  const last = match.innings.length === 2;
  // "bar": a pick sheet's sticky button row (.sheet-actions)
  if (inline === "bar") return `<button type="button" data-action="end-innings" class="ghost">${last ? "Finish match" : "End innings"}</button>`;
  return inline
    ? `<button type="button" data-action="end-innings" class="ghost small">${last ? "End · finish match" : "End innings"}</button>`
    : `<button type="button" data-action="end-innings" class="link-btn end-innings-sheet">${last ? "End innings · finish match" : "End innings"}</button>`;
}

/* "Match options" (the top bar's ⋯, or the opening sheet's link): change
   who bats first, switch players between squads, forfeit, cancel. One
   sheet whose content follows ui.matchMenu ("menu" | "squads"), like the
   wicket sheet -- never a separate screen. Checked in render() before the
   opening/batsman/bowler sheets, so it can interrupt any of them. The
   risky rows (toss restart, forfeit, cancel) go through askConfirm. */
function renderMatchMenuModal(match){
  const view = ui.matchMenu;
  const cur = currentInnings(match);
  const started = matchHasStarted(match);
  const otherFirst = match.battingFirst === "A" ? "B" : "A";
  const scoreLine = `${cur.runs}-${cur.wickets} (${oversDisplay(cur.legalBalls, cur.ballsPerOver)})`;
  const sheet = (inner, danger) => `<div class="modal-backdrop"><div class="modal${danger ? " danger" : ""}" data-keep-scroll="match-${view}">${inner}</div></div>`;

  if (view === "squads" && match.squads){
    const side = key => {
      const other = key === "A" ? "B" : "A";
      const names = match.squads[key] || [];
      const visiting = isVisitingSide(match, key);
      // On a visiting side, guests are the visitors themselves; a club player is lent.
      const tag = n => isGuestInMatch(match, n) ? (visiting ? "" : "guest") : visiting && rosterEntryFor(n) ? "club" : "";
      return `
        <div class="squad-col">
          <div class="squad-col-head"><span class="team-dot team-dot-${key}"></span><b>${escapeHtml(teamName(match, key))}</b><span class="muted n">${names.length}</span></div>
          ${visiting ? `<p class="squad-visitors">Visitors</p>` : ""}
          ${names.length ? names.map(n => playerHasPlayed(match, n)
            ? `<div class="squad-player played"><span class="name">${escapeHtml(n)}<span class="sub">${tag(n) ? `${tag(n)} · ` : ""}played</span></span></div>`
            : `<button type="button" data-action="move-squad-player" data-name="${escapeHtml(n)}" class="squad-player" aria-label="Move ${escapeHtml(n)} to ${escapeHtml(teamName(match, other))}"><span class="name">${escapeHtml(n)}${tag(n) ? `<span class="sub guest">${tag(n)}</span>` : ""}</span><span class="move">${key === "A" ? "→" : "←"}</span></button>`
          ).join("") : `<p class="hint">Nobody yet.</p>`}
        </div>`;
    };
    const inSquads = new Set([...(match.squads.A || []), ...(match.squads.B || [])].map(n => n.toLowerCase()));
    const addable = suggestionPlayerNames().filter(n => !inSquads.has(n.toLowerCase()));
    return sheet(`
      <div class="wicket-modal-head"><h2>Switch players</h2><span class="n batter">this match only</span></div>
      ${ui.squadError ? `<p class="form-error">${escapeHtml(ui.squadError)}</p>` : ""}
      <div class="squad-board">${side("A")}${side("B")}</div>
      <form id="squad-add-form" class="squad-add">
        <div class="section-label">Add a late arrival</div>
        <div class="tile-fieldset">
          <label><input type="radio" name="side" value="A" checked> ${escapeHtml(teamName(match, "A"))}</label>
          <label><input type="radio" name="side" value="B"> ${escapeHtml(teamName(match, "B"))}</label>
        </div>
        ${renderNameCombo("", `name="name" required maxlength="24" placeholder="${match.clubId ? "Search the roster or type a name" : "Search players or type a name"}"`, addable)}
        ${match.clubId ? `
        <div class="tile-fieldset">
          <label><input type="radio" name="kind" value="club" checked> Club player</label>
          <label><input type="radio" name="kind" value="guest"> Guest</label>
        </div>` : ""}
        <button type="submit" class="ghost" style="width:100%;">Add to squad</button>
      </form>
      <div class="sheet-actions"><button type="button" data-action="close-match-menu" class="primary">Done</button></div>`);
  }
  const row = (action, icon, title, sub, extra) => `
    <button type="button" data-action="${action}" ${extra || ""} class="menu-row">
      <span class="menu-row-icon">${icon}</span>
      <span class="menu-row-text"><span class="title">${title}</span><span class="sub">${sub}</span></span>
      <span class="menu-row-chev">›</span>
    </button>`;
  return sheet(`
    <div class="wicket-modal-head"><h2>Match options</h2><span class="n batter">${escapeHtml(match.teamA)} v ${escapeHtml(match.teamB)} · ${scoreLine}</span></div>
    <div class="menu-list">
      ${row("swap-toss", "⇄", "Change who bats first", started
        ? `Toss got reversed? Restarts from ball one with ${escapeHtml(teamName(match, otherFirst))} batting`
        : `Nothing bowled yet: ${escapeHtml(teamName(match, otherFirst))} bats first instead`)}
      ${match.status === "live" && canSwapStrike(cur) ? row("swap-strike", "⇅", "Swap strike", `Put ${escapeHtml(liveName(cur.nonStriker))} on strike instead of ${escapeHtml(liveName(cur.striker))}`) : ""}
      ${(n => n ? row("bat-alone-instead", "1", `${escapeHtml(liveName(n === cur.striker ? cur.nonStriker : cur.striker))} bats alone`,
        `Nobody else was left? ${escapeHtml(n)} comes off: last man stands`, `data-name="${escapeHtml(n)}"`) : "")(batAloneInsteadName(match))}
      ${retireAllowed(match) ? row("open-retire", "🩹", "Retire a batter", "Retired hurt (or retired not out): not a wicket, and they can bat again later") : ""}
      ${match.innings.some(i => i.log && i.log.some(x => x.t === "ball")) ? row("open-edit-balls", "✎", "Edit an earlier ball", "Wrong runs, a missed wide or wicket? Fix it from ball by ball") : ""}
      ${canReplacePick(match) && match.innings.some((i, idx) => { const p = replaceablePlayers(match, idx); return p.batters.length || p.bowlers.length; })
        ? row("open-replace-chooser", "↔", "Change a player", "Picked the wrong batter or bowler? Swap in who it really was") : ""}
      ${ballEditAllowed(match) ? row("open-score-set", "#", "Set the final score", "Skip ball by ball: type each side's runs, wickets and overs") : ""}
      ${reopenableInnings(match).map(i => row("reopen-innings", "↺", `Reopen ${escapeHtml(possessive(teamName(match, match.innings[i].battingTeam)))} innings`, match.innings[i + 1]
        ? `Ended too early? Clears ${escapeHtml(possessive(teamName(match, match.innings[i + 1].battingTeam)))} innings so far and carries on from ${inningsScoreText(match.innings[i])}`
        : `Ended too early? Carry on batting from ${inningsScoreText(match.innings[i])}`, `data-inn="${i}"`)).join("")}
      ${unnamedPlayers(match).map(u => row("name-later", "?", `Name ${escapeHtml(u.name)}`,
        `Who ${u.role === "batter" ? "batted" : "bowled"} for ${escapeHtml(teamName(match, u.role === "batter" ? match.innings[u.inn].battingTeam : match.innings[u.inn].bowlingTeam))}? Leave it till you know`,
        `data-name="${escapeHtml(u.name)}"`)).join("")}
      ${!cur.complete ? row("open-catch-up", "⏩", "Catch up the score", "Missed some balls? Enter the score as it is now and carry on") : ""}
      ${match.squads ? row("match-menu-view", "👥", "Switch players between sides", "Move a player to the other team, or add a late arrival", `data-view="squads"`) : ""}
      ${matchHasNicknames() ? `
        <button type="button" data-action="toggle-nicknames" class="menu-row" role="switch" aria-checked="${!!state.useNicknames}">
          <span class="menu-row-icon">Aa</span>
          <span class="menu-row-text"><span class="title">Show nicknames</span><span class="sub">Scoreboard and scorecard, where a player has one</span></span>
          <span class="toggle-pill ${state.useNicknames ? "on" : ""}" aria-hidden="true"><span></span></span>
        </button>` : ""}
      ${!cur.complete ? row("end-innings", "⏹", match.innings.length === 2 ? "End innings · finish match" : "End innings", match.innings.length === 2
        ? "Rain or time? Close the chase now and work out the result from the scores"
        : `Rain, time or a declaration? Close ${escapeHtml(teamName(match, cur.battingTeam))}'s innings now`) : ""}
      ${row("open-forfeit", "🚩", "Forfeit", "End now and award the match to the other team")}
      ${row("ask-cancel-match", "✕", "Cancel match", "Started by mistake? Discard it with no result")}
    </div>
    <div class="sheet-actions"><button type="button" data-action="close-match-menu" class="ghost">Close</button></div>`);
}

/* The live screen's full scorecard, as a sheet over the board
   (ui.liveScorecard) rather than growing the fixed-height screen. The
   innings in play opens first (renderScorecard: innings tabs, then
   Scorecard / Ball by ball). Back / ✕ / Close closes it. */
function renderLiveScorecardModal(match){
  return `
    <div class="modal-backdrop">
      <div class="modal scorecard-modal" data-keep-scroll="live-scorecard" role="dialog" aria-label="Full scorecard">
        <div class="wicket-modal-head">
          <h2>Scorecard</h2>
          <span class="n batter">${escapeHtml(match.teamA)} v ${escapeHtml(match.teamB)}</span>
          <button type="button" data-action="close-live-scorecard" class="sheet-close" aria-label="Close scorecard">✕</button>
        </div>
        ${renderScorecard(match)}
        <div class="sheet-actions"><button type="button" data-action="close-live-scorecard" class="ghost">Close</button></div>
      </div>
    </div>`;
}

/* Flip who bats first by restarting the fixture (restartMatch). Snapshotted
   first, so the opening sheet's Undo can bring the old match back. */
function swapToss(){
  const m = state.match;
  if (!m || m.status === "complete") return;
  pushSnapshot();
  state.match = restartMatch(m, m.battingFirst === "A" ? "B" : "A");
  ui.matchMenu = null; ui.pendingExtra = null; resetWicketUi();
  save(); render();
}

/* Before anything is recorded the flip is instant (nothing to lose); after,
   it restarts from ball one, so it asks first. */
function askSwapToss(){
  const m = state.match;
  if (!m || m.status === "complete") return;
  ui.matchMenu = null;
  if (!matchHasStarted(m)){ swapToss(); return; }
  const cur = currentInnings(m);
  const other = teamName(m, m.battingFirst === "A" ? "B" : "A");
  askConfirm({
    title: "Change who bats first?", icon: "⇄",
    body: `<p><b>${escapeHtml(other)}</b> will bat first instead. The match restarts from ball one with the same settings, so everything scored so far (<b class="n">${m.innings.length > 1 ? "both innings" : `${cur.runs}-${cur.wickets} (${oversDisplay(cur.legalBalls, cur.ballsPerOver)})`}</b>) is discarded.</p><p class="hint">Undo on the openers sheet brings it back.</p>`,
    confirmLabel: `Restart with ${other} batting`,
    onConfirm: () => swapToss()
  });
}
function askCancelMatch(){
  const m = state.match;
  if (!m || m.status === "complete") return;
  ui.matchMenu = null;
  const cur = currentInnings(m);
  askConfirm({
    title: m.superOverOf ? "Cancel this super over?" : "Cancel this match?", icon: "✕",
    body: m.superOverOf ? cancelSuperOverText(m) : m.reopenedFrom && state.matchHistory[m.reopenedFrom]
      ? `<p>This match was finished, then reopened. Cancelling throws away the changes since then; match history keeps the result it had (<b>${escapeHtml(state.matchHistory[m.reopenedFrom].result || "")}</b>). This can't be undone.</p>`
      : `<p>Started by mistake? The match is thrown away: no result, and nothing goes into stats, standings${m.clubId ? " or the club's cloud records" : ""}.${matchHasStarted(m) ? ` What's been scored so far (<b class="n">${cur.runs}-${cur.wickets}</b>) is lost.` : ""} This can't be undone.</p>${m.clubId ? `<p class="hint">Players already added to the club roster during this match stay on it.</p>` : ""}`,
    confirmLabel: m.superOverOf ? "Cancel super over" : "Cancel match", cancelLabel: "Keep playing",
    onConfirm: () => cancelMatch()
  });
}

/* Throw away a match in progress: nothing is archived or synced (archiving
   only ever happens on completion -- see maybeArchiveCompletedMatch), so
   dropping state.match is the whole job. No undo: there's no match left
   to undo into, which is why the sheet asks first. */
function cancelMatch(){
  if (!state.match || state.match.status === "complete") return;
  leaveMatch();
}

/* Clear state.match and go back to wherever the match was started from.
   Shared by the Result screen's exit button and cancelMatch. */
function leaveMatch(){
  const tournamentId = state.match.tournamentId;
  const clubId = state.match.clubId;
  state.match = null; state.snapshots = []; ui = defaultUi();
  navReplaceNext = true; // this entry (Live/Result) is replaced, never returned to
  if (clubId && tournamentId){
    // a club's own Local-tier tournament -- tournamentId is a cloud
    // `tournaments` row here, NOT a key into local state.tournaments.
    ui.currentClubId = clubId; ui.currentTournamentId = tournamentId; state.view = "clubTournamentDashboard";
  }
  else if (clubId){ state.activeClubId = clubId; state.view = "home"; } // the club's Home; render() loads it
  else if (tournamentId){ state.activeTournamentId = tournamentId; state.view = "tournamentDashboard"; }
  else state.view = "home";
  save(); render();
}

function builderRosterMatchName(name){
  const key = (name || "").trim().toLowerCase();
  return !!key && suggestionPlayerNames().some(n => n.toLowerCase() === key);
}
function handleSquadAddSubmit(e){
  e.preventDefault();
  const f = new FormData(e.target);
  const name = resolveTypedName(f.get("name"));
  const side = f.get("side") === "B" ? "B" : "A";
  const guest = !!state.match.clubId && f.get("kind") === "guest"; // guest matches have no club/guest split
  const err = guest && builderRosterMatchName(name)
    ? `${name} is on the club roster. Add them as a club player instead.`
    : addSquadPlayer(state.match, name, side);
  ui.squadError = err;
  if (!err && guest) state.match.guestNames = [...(state.match.guestNames || []), name];
  if (!err) save(); // roster/global registration happens when they actually play (registerMatchPlayer)
  render();
}

function handleOpeningSubmit(e){
  e.preventDefault();
  const f = new FormData(e.target);
  const striker = resolveTypedName(f.get("striker"));
  const nonStriker = resolveTypedName(f.get("nonStriker"));
  const bowler = resolveTypedName(f.get("bowler"));
  if (!striker || !nonStriker || !bowler) return;
  if (striker.toLowerCase() === nonStriker.toLowerCase()){
    showFormError(e.target, "Striker and non-striker must be different players."); return;
  }
  const innOpen = currentInnings(state.match);
  const openers = [striker, nonStriker];
  if (openers.some(n => n.toLowerCase() === bowler.toLowerCase())){
    showFormError(e.target, `${bowler} can't bat and bowl in the same innings — they'd be on both teams.`); return;
  }
  const conflict = openers.map(n => playerSideConflict(state.match, n, innOpen.battingTeam)).find(Boolean)
    || playerSideConflict(state.match, bowler, innOpen.bowlingTeam);
  if (conflict){ showFormError(e.target, conflict); return; }
  confirmUnlisted(state.match, [
    { name: striker, teamKey: innOpen.battingTeam }, { name: nonStriker, teamKey: innOpen.battingTeam }, { name: bowler, teamKey: innOpen.bowlingTeam }
  ], picks => {
    if (!state.match || state.match.status !== "opening") return;
    pushSnapshot();
    const inn = currentInnings(state.match);
    ui.opening = null;
    openInnings(inn, striker, nonStriker, bowler);
    const pk = n => picks[n.toLowerCase()];
    registerMatchPlayer(striker, inn.battingTeam, pk(striker)); registerMatchPlayer(nonStriker, inn.battingTeam, pk(nonStriker)); registerMatchPlayer(bowler, inn.bowlingTeam, pk(bowler));
    state.match.status = "live";
    save(); render();
  });
}

/* A typed name that isn't on that side's list -- its squad, else the club
   roster / guest players (pickPool) -- and hasn't played for that side in
   this match yet is asked about before it's recorded: a typo would become a
   new player. A side with no list at all has nothing to compare against, and
   a visiting side's list may be just the club roster to lend from (a
   friendly's visitors: lendOnlySide), so neither asks. Placeholders (Bat ?1)
   never ask. */
function unlistedNames(match, entries){
  const seen = new Set();
  return entries.filter(({ name, teamKey }) => {
    const key = (name || "").trim().toLowerCase();
    if (!key || seen.has(key) || isUnnamedPlayer(name) || lendOnlySide(match, teamKey)) return false;
    seen.add(key);
    const pool = pickPool(teamKey);
    if (!pool.length || pool.some(n => n.toLowerCase() === key)) return false;
    return playerTeamInMatch(match, name) !== teamKey;
  });
}
/* `proceed(picks)`: picks = { [lowercase name]: { id, row } | { someoneNew } }
   for the names asked "Which …?" -- in a club match, a typed name players on
   the platform already have (find_players_named, supabase/025) is asked
   about first: one of them (registerMatchPlayer records their id, and the
   club's side adds them to the roster), or someone new. A name nobody has,
   or with no connection (or before 025), gets the "Add player?" below. A
   tournament's visiting side never asks (its newcomers are guests). */
function confirmUnlisted(match, entries, proceed){
  const fresh = unlistedNames(match, entries);
  if (!fresh.length){ proceed({}); return; }
  const picks = {};
  const askable = f => !!match.clubId && !(match.matchType !== "friendly" && isVisitingSide(match, f.teamKey));
  const go = found => {
    const known = fresh.map((f, i) => ({ f, rows: found[i] })).filter(x => x.rows && x.rows.length);
    const rest = fresh.filter((f, i) => !(found[i] && found[i].length));
    const next = k => {
      if (k < known.length){
        const { f, rows } = known[k];
        askIsThisHim(f.name, rows, { where: "on the platform", note: `For ${teamName(match, f.teamKey)}.`,
          onPick: pick => { picks[f.name.toLowerCase()] = pick; next(k + 1); } });
      } else if (rest.length) confirmAddNew(match, rest, () => proceed(picks));
      else proceed(picks);
    };
    next(0);
  };
  // Only a lookup waits (a club match, online); otherwise it asks at once, as before.
  if (!supabaseClient || needsInternet() || !fresh.some(askable)){ go(fresh.map(() => null)); return; }
  Promise.all(fresh.map(f => askable(f) ? findPlayersNamed(f.name, match.clubId) : Promise.resolve(null))).then(go);
}
// The plain "Add player?" for names nobody on the platform has (or that can't be looked up).
function confirmAddNew(match, fresh, proceed){
  const one = fresh.length === 1;
  const list = match.squads ? "this match's squad" : match.clubId ? "the club roster" : "your players list";
  // A visiting tournament team's newcomers play as guests (registerMatchPlayer).
  const visitors = fresh.every(f => isVisitingSide(match, f.teamKey));
  askConfirm({
    title: one ? `Add ${fresh[0].name}?` : "Add new players?", icon: "👤", tone: "primary",
    body: `<p>${one ? "This name isn't" : "These names aren't"} in ${list}:</p>`
      + `<ul class="confirm-names">${fresh.map(f => `<li><b>${escapeHtml(f.name)}</b> · ${escapeHtml(teamName(match, f.teamKey))}</li>`).join("")}</ul>`
      + `<p class="hint">${visitors ? `Add ${one ? "them" : "them all"} as ${one ? "a visitor" : "visitors"} (not added to the club)` : `Add ${one ? "them as a new player" : "them as new players"}`} and carry on? Check the spelling: a typo becomes a separate player.</p>`,
    confirmLabel: one ? "Add player" : "Add players", cancelLabel: "Go back",
    onConfirm: () => { proceed(); }
  });
}

/* The dismissal banner reads from the last `inn.fallOfWickets` entry's
   `batsman` (see recordBall's `outName` local) rather than re-deriving
   who's out from the null slot -- the null slot only says *where*, not
   *who was there*. Everyone who can still bat for this side (pickPool ->
   pickCandidates: the squad, else the club roster / guest players) is a
   one-tap row; the box on top filters them or takes a new name; "carry on
   unnamed" scores on with a placeholder to be named later. */
function renderNewBatsmanModal(inn, slot){
  const m = state.match;
  const endBadge = slot === "striker" ? "STRIKER'S END" : "NON-STRIKER'S END";
  const lastFow = inn.fallOfWickets.length ? inn.fallOfWickets[inn.fallOfWickets.length - 1] : null;
  const dismissed = lastFow && lastFow.batsman ? inn.batting.stats[lastFow.batsman] : null;
  // The crease is empty because a batter just retired (retireBatter), not a wicket.
  const retiring = freshRetirement(inn);
  // Retired batters who can come back in now, and whether anyone else is left to bat.
  const comeBack = retiredBatters(inn, true);
  const yetToBat = pickCandidates(m, pickPool(inn.battingTeam), "batter");
  // Nobody left to pick: the side had a list (its squad, else the club roster
  // or guest players) and everyone on it has batted. (A friendly's visitors'
  // list is only club players to lend, so it says nothing about who's left.)
  const listed = pickPool(inn.battingTeam).length && !lendOnlySide(m, inn.battingTeam);
  const noneLeft = !!listed && !yetToBat.length && !comeBack.length;
  const allBatted = noneLeft || (m.playersPerSide != null && inn.batting.order.length >= m.playersPerSide && retiredBatters(inn).length > 0);
  // That was the last man. Last man stands: the batter still in carries on
  // alone (batAlone); otherwise the side is all out (declareAllOut). Under the
  // list, or first and primary on the sheet once nobody is left to pick.
  const survivor = canBatAlone(inn) ? inn.striker || inn.nonStriker : null;
  const allOut = canDeclareAllOut(inn);
  const lastManBtn = primary => survivor ? `
    <button type="button" data-action="bat-alone" class="${primary ? "primary" : "ghost"} bat-alone-btn">
      <span class="main">${escapeHtml(liveName(survivor))} bats alone</span>
      <span class="sub">No one else to bat</span>
    </button>` : allOut ? `
    <button type="button" data-action="all-out" class="${primary ? "primary" : "ghost"} bat-alone-btn">
      <span class="main">All out</span>
      <span class="sub">No one else to bat</span>
    </button>` : "";
  return `
    <div class="modal-backdrop with-score">
      ${renderSheetScore(state.match, inn)}
      <div class="modal" data-keep-scroll="new-batsman">
        <div class="wicket-modal-head">
          <h2>New batsman</h2>
          <span class="end-badge">${endBadge}</span>
        </div>
        ${retiring ? `
          <div class="dismissal-banner retired">
            <span class="name">${escapeHtml(retiring.name)}</span>
            <span class="n detail">${escapeHtml(RETIRE_REASONS[retiring.reason] || "retired hurt")} · ${retiring.runs} (${retiring.balls})</span>
          </div>
        ` : lastFow && dismissed ? `
          <div class="dismissal-banner">
            <span class="name">${escapeHtml(lastFow.batsman)}</span>
            <span class="n detail">${escapeHtml(dismissed.howOut || "")} · ${dismissed.runs} (${dismissed.balls})</span>
          </div>
        ` : ""}
        ${noneLeft ? lastManBtn(true) : ""}
        <form id="new-batsman-form">
          <div class="form-error"></div>
          ${renderUnnamedButton("batter")}
          ${renderPickSearch("Send in")}
          ${comeBack.length ? `
            <div class="section-label">Retired · can bat again</div>
            <div class="bowler-pick-list">${comeBack.map(n => { const s = inn.batting.stats[n]; return pickRowHtml(n, "pick-batter", `${s.runs} (${s.balls})`); }).join("")}</div>
          ` : ""}
          ${allBatted && !survivor && !(noneLeft && allOut) ? `<p class="hint">Everyone else has batted.</p>` : ""}
          ${renderPickRows(lendOnlySide(state.match, inn.battingTeam) ? "Lend a club player" : state.match.squads ? "Yet to bat" : "Players", yetToBat, "pick-batter")}
          ${renderPickRows(othersSectionLabel(inn.battingTeam), pickCandidates(m, pickPoolOthers(inn.battingTeam), "batter"), "pick-batter")}
          ${noneLeft ? "" : lastManBtn(false)}
        </form>
        <div class="sheet-actions">
          <button type="button" data-action="undo" class="undo-chip" ${state.snapshots.length ? "" : "disabled"}>${retiring ? "UNDO RETIRE" : "UNDO BALL"}</button>
          ${renderEndInningsButton(state.match, inn, "bar", allBatted && !survivor && !allOut)}
          ${renderPickLaterButton(true)}
        </div>
      </div>
    </div>
  `;
}

/* Last man stands, nobody left to come in: the batter still in goes on alone. */
function handleBatAlone(){
  const m = state.match;
  const inn = m && m.status === "live" ? currentInnings(m) : null;
  if (!inn || !canBatAlone(inn)) return;
  pushSnapshot();
  batAlone(inn);
  ui.pickDismissed = null;
  save(); render();
}

/* That was the last man: nobody else bats, the side is all out now
   (declareAllOut). Asks first, since it ends the innings (in a chase, the
   match); the innings break / Result can reopen it, and Undo takes it back. */
function handleAllOut(){
  const m = state.match;
  const inn = m && m.status === "live" ? currentInnings(m) : null;
  if (!inn || !canDeclareAllOut(inn)) return;
  const bat = teamName(m, inn.battingTeam), bowl = teamName(m, inn.bowlingTeam);
  const chase = m.innings.length === 2;
  const p = JSON.parse(JSON.stringify(m));
  declareAllOut(currentInnings(p)); afterBall(p);
  askConfirm({
    title: `${bat} all out?`, icon: "☝️",
    body: `<p>Nobody else bats: ${escapeHtml(bat)} are all out for <b class="n">${inn.runs}</b> (${inn.wickets} wicket${inn.wickets === 1 ? "" : "s"}, ${oversDisplay(inn.legalBalls, inn.ballsPerOver)} ov).</p>
      <p>${chase ? escapeHtml(p.result || "") : `${escapeHtml(bowl)} will need <b class="n">${inn.runs + 1}</b> to win.`}</p>`,
    confirmLabel: chase ? "All out · end match" : "All out",
    onConfirm: () => {
      const live = state.match && state.match.status === "live" ? currentInnings(state.match) : null;
      if (!live || !canDeclareAllOut(live)) return;
      pushSnapshot();
      declareAllOut(live); afterBall(state.match);
      ui.pickDismissed = null;
      maybeArchiveCompletedMatch(state.match);
      save();
    }
  });
}

function handleNewBatsmanSubmit(e){
  e.preventDefault();
  submitNewBatsman(resolveTypedName(new FormData(e.target).get("name")), e.target);
}

/* The one place a new batsman's name is checked and applied. */
function submitNewBatsman(name, form){
  const inn = currentInnings(state.match);
  const slot = pendingBatsmanSlot(inn);
  if (!slot || !name) return;
  // A retired batter coming back in: their innings carries on (sendInBatter).
  const retired = retiredBatters(inn).find(n => n.toLowerCase() === name.toLowerCase());
  if (retired){
    if (!retiredBatters(inn, true).includes(retired)){
      showFormError(form, `${retired} has only just retired. They can bat again once a wicket falls or another batter retires.`); return;
    }
    pushSnapshot();
    sendInBatter(inn, retired);
    save(); render();
    return;
  }
  if (isUnnamedPlayer(name)){ showFormError(form, "That name is kept for unnamed players. Use “Continue without naming” instead."); return; }
  const other = slot === "striker" ? inn.nonStriker : inn.striker;
  if (other && name.toLowerCase() === other.toLowerCase()){
    showFormError(form, "That player is already at the crease."); return;
  }
  // Case-insensitive, like every other name check: "kusal" is the same person as "Kusal".
  const outName = inn.batting.order.find(n => n.toLowerCase() === name.toLowerCase() && inn.batting.stats[n].out);
  if (outName){
    showFormError(form, `${outName} is already out.`); return;
  }
  const sideConflict = playerSideConflict(state.match, name, inn.battingTeam);
  if (sideConflict){ showFormError(form, sideConflict); return; }
  confirmUnlisted(state.match, [{ name, teamKey: inn.battingTeam }], picks => {
    if (pendingBatsmanSlot(currentInnings(state.match)) !== slot) return;   // something else filled it meanwhile
    pushSnapshot();
    sendInBatter(inn, name);
    registerMatchPlayer(name, inn.battingTeam, picks[name.toLowerCase()]);
    save(); render();
  });
}

/* Previous-over bowlers get a real one-tap row (their own figures shown)
   instead of only being typeable via the datalist -- the common case at
   the top of a new over is picking someone who's already bowled. The
   over-before's bowler is excluded from that tappable list (mirroring
   handleNewBowlerSubmit's own check) and shown struck-through/disabled
   instead, so the "can't bowl two in a row" rule reads as a fact about
   that row, not just an error you'd only see after trying. */
function renderNewBowlerModal(inn){
  const bpo = inn.ballsPerOver;
  const overNumber = Math.floor(inn.legalBalls / bpo) + 1;
  // Each unnamed over has its own placeholder -- they're never offered again.
  const pickable = inn.bowling.order.filter(name => name !== inn.lastOverBowler && !isUnnamedPlayer(name));
  // Both groups are always listed; the match preset says which comes first
  // (freshBowlersFirst: those yet to bowl).
  const bowled = pickable.length || inn.lastOverBowler ? `
            <div class="section-label">Already bowled</div>
            <div class="bowler-pick-list">
              ${pickable.map(name => {
                const b = inn.bowling.stats[name];
                return pickRowHtml(name, "pick-bowler", `${oversDisplay(b.legalBalls, bpo)}-${b.maidens}-${b.runs}-${b.wickets}`);
              }).join("")}
              ${inn.lastOverBowler ? `
                <div class="bowler-pick-row disabled">
                  <span class="name strike">${escapeHtml(inn.lastOverBowler)}</span>
                  <span class="reason">bowled the ${overNumber - 1}${ordinalSuffix(overNumber - 1)}</span>
                </div>
              ` : ""}
            </div>` : "";
  const fresh = renderPickRowsAll(lendOnlySide(state.match, inn.bowlingTeam) ? "Lend a club player" : "Yet to bowl", inn.bowlingTeam, "bowler", "pick-bowler");
  return `
    <div class="modal-backdrop with-score">
      ${renderSheetScore(state.match, inn)}
      <div class="modal" data-keep-scroll="new-bowler">
        <div class="wicket-modal-head">
          <h2>New bowler</h2>
          <span class="n batter">${overNumber}${ordinalSuffix(overNumber)} over · ${bpo} balls</span>
        </div>
        <form id="new-bowler-form">
          <div class="form-error"></div>
          ${renderUnnamedButton("bowler")}
          ${renderPickSearch("Bowl")}
          ${state.match.freshBowlersFirst ? fresh + bowled : bowled + fresh}
        </form>
        <div class="sheet-actions">
          <button type="button" data-action="undo" class="undo-chip" ${state.snapshots.length ? "" : "disabled"}>UNDO BALL</button>
          ${renderEndInningsButton(state.match, inn, "bar")}
          ${renderPickLaterButton(true)}
        </div>
      </div>
    </div>
  `;
}

/* The pick sheets' building blocks: a box that filters the rows below as
   you type and, for someone who isn't listed, takes a new name (its button
   submits the form, so every check in the submit handler applies); one tap
   per listed player; and the way to carry on without a name. DOM-only
   filtering (the delegated input listener, [data-pick-filter]). */
function renderPickSearch(submitLabel, action){
  // `action`: the button takes the typed name itself instead of submitting
  // (the opening sheet's box fills a slot; its form submits Start innings).
  return `
    <div class="pick-search">
      <input name="name" ${action ? "" : "required "}maxlength="24" placeholder="Search, or type a new name" data-pick-filter ${action ? `data-pick-enter="${action}" ` : ""}autocomplete="off" autocapitalize="words" ${action ? `enterkeyhint="done" ` : ""}aria-label="Search or type a name">
      <button type="${action ? "button" : "submit"}" ${action ? `data-action="${action}" ` : ""}class="primary">${submitLabel}</button>
    </div>
    <p class="hint pick-none" hidden>No match: ${submitLabel} uses this name.</p>`;
}
// DOM-only: hide the rows (and empty sections) that don't match the box --
// matched from the start of a name's words, a nickname or "#jersey" (nameSearchHit).
function applyPickFilter(input){
  const sheet = input.closest(".modal"), q = input.value.trim().toLowerCase();
  if (!sheet) return;
  let shown = 0;
  sheet.querySelectorAll(".pick-row-item").forEach(row => { row.hidden = !nameSearchHit(row.dataset.search, q); if (!row.hidden) shown++; });
  sheet.querySelectorAll(".bowler-pick-list").forEach(list => {
    const any = [...list.children].some(c => !c.hidden && c.classList.contains("pick-row-item"));
    list.hidden = !!q && !any;
    const label = list.previousElementSibling;
    if (label && label.classList.contains("section-label")) label.hidden = list.hidden;
  });
  const none = sheet.querySelector(".pick-none"); if (none) none.hidden = !q || shown > 0;
}
function pickRowHtml(name, action, figs, active, cls){
  const r = rosterEntryFor(name);
  const nick = r && r.nickname ? r.nickname.trim() : "";
  const jersey = r && r.jersey_no != null ? `#${r.jersey_no}` : "";
  const search = nameSearchKey(name, nick, jersey);
  // A batter / bowler close to a career milestone says so ("8 to 500 runs", pickMilestoneNote).
  const note = pickMilestoneNote(name, action);
  return `<button type="button" data-action="${action}" data-name="${escapeHtml(name)}" data-search="${escapeHtml(search)}" class="${cls || "bowler-pick-row"} pick-row-item${active ? " active" : ""}"${active ? ` aria-pressed="true"` : ""}>`
    + `<span class="name">${jersey ? `<span class="pick-jersey">${jersey}</span> ` : ""}${escapeHtml(name)}${nick ? ` <span class="combo-nick">${escapeHtml(nick)}</span>` : ""}${note ? `<span class="pick-milestone">${escapeHtml(note)}</span>` : ""}</span>`
    + (figs ? `<span class="n figs">${figs}</span>` : "")
    + `</button>`;
}
function renderPickRows(label, names, action){
  if (!names.length) return "";
  return `
    <div class="section-label">${label}</div>
    <div class="bowler-pick-list">${names.map(n => pickRowHtml(n, action)).join("")}</div>`;
}
/* "Continue without naming", first thing on the new batter / bowler sheets:
   scoring goes on with a placeholder (the sub-line says which), named later
   by tapping it. One compact button, so the list still starts near the top. */
function renderUnnamedButton(role){
  const next = nextUnnamedName(state.match, role);
  return `
    <button type="button" data-action="pick-unnamed" class="unnamed-btn" aria-label="Continue without naming: scores as ${escapeHtml(next)} for now">
      <span class="txt">
        <span class="main">Continue without naming</span>
        <span class="sub">Shows as “${escapeHtml(next)}” · name them later</span>
      </span>
      <span class="chev" aria-hidden="true">›</span>
    </button>`;
}
/* Carry on without a name: the slot gets the next placeholder (see
   nextUnnamedName). Logged like any name, so a later ball edit keeps it. */
function pickUnnamed(){
  const m = state.match;
  if (!m || m.status !== "live") return;
  const inn = currentInnings(m);
  if (pendingBatsmanSlot(inn)){
    pushSnapshot();
    sendInBatter(inn, nextUnnamedName(m, "batter"));
  } else if (!inn.bowler){
    pushSnapshot();
    setBowler(inn, nextUnnamedName(m, "bowler"));
  } else return;
  save(); render();
}

function confirmNewBowler(name, pick){
  const inn = currentInnings(state.match);
  if (inn.bowler || !name) return;
  if (inn.lastOverBowler && name.toLowerCase() === inn.lastOverBowler.toLowerCase()) return;
  pushSnapshot();
  setBowler(inn, name);
  registerMatchPlayer(name, inn.bowlingTeam, pick);
  save(); render();
}

function handleNewBowlerSubmit(e){
  e.preventDefault();
  submitNewBowler(resolveTypedName(new FormData(e.target).get("name")), e.target);
}

/* A typed/searched name -- unlike the "already bowled" rows (pick-bowler),
   it may not have played yet, so it needs the side check too. */
function submitNewBowler(name, form){
  const inn = currentInnings(state.match);
  if (inn.bowler || !name) return;
  if (isUnnamedPlayer(name)){ showFormError(form, "That name is kept for unnamed players. Use “Continue without naming” instead."); return; }
  if (inn.lastOverBowler && name.toLowerCase() === inn.lastOverBowler.toLowerCase()){
    showFormError(form, `${name} can't bowl two overs in a row.`); return;
  }
  const sideConflict = playerSideConflict(state.match, name, inn.bowlingTeam);
  if (sideConflict){ showFormError(form, sideConflict); return; }
  confirmUnlisted(state.match, [{ name, teamKey: inn.bowlingTeam }], picks => confirmNewBowler(name, picks[name.toLowerCase()]));
}

function showFormError(form, msg){
  const el = form && form.querySelector(".form-error");
  if (!el) return;
  el.textContent = friendlyError(msg);
  // Nudge it for every new error, even the same text twice in a row.
  el.classList.remove("shake");
  if (msg){ void el.offsetWidth; el.classList.add("shake"); }
}
/* A raw fetch failure reads as gibberish ("TypeError: Failed to fetch").
   While the device is online that means the server itself couldn't be
   reached (e.g. a paused Supabase project, a VPN/proxy or firewall
   blocking it) -- don't tell the user they're offline then. */
function friendlyError(msg){
  if (!msg || !/failed to fetch|networkerror|load failed|network request failed/i.test(String(msg))) return msg;
  return isOnline()
    ? "Couldn't reach the cricket.lk server. Your internet looks fine, so the server may be down, or a VPN, proxy or firewall may be blocking it. Try again in a moment."
    : "You're offline. This needs an internet connection — try again when you're back online.";
}

/* --- wicket modal (caught / run-out / stumped capture a fielder: optional, or required by the preset) --- */
/* One sheet for every dismissal type, not a menu screen that swaps to a
   separate detail screen for caught/run-out. Tapping Bowled/LBW/Hit wicket
   still fires immediately via confirmWicket() (same speed as always --
   there's nothing to enter for those, so a second confirm tap would only
   slow down the common case). Caught/Run out/Stumped instead select
   themselves (ui.wicketFlow holds which) and the sheet grows a fielder (the
   keeper, for a stumping)/end/runs section plus a Confirm button below the
   same type grid -- still exactly two taps total, just no full-screen swap. */
function renderWicketModal(inn){
  const match = state.match;
  const selected = ui.wicketFlow;
  const isRunout = selected === "runout";
  const isCaught = selected === "caught";
  const isStumped = selected === "stumped";
  const strikerStats = inn.striker ? inn.batting.stats[inn.striker] : null;
  // A wicket off a wide / no-ball (ui.wicketExtra, from the extra-runs sheet).
  const extra = ui.wicketExtra;
  const allowed = wicketTypesFor(inn.freeHit, extra);
  const extraLabel = extra === "wide" ? "Wide" : extra === "noball" ? "No ball" : null;
  const extraBase = extra === "wide" ? inn.wideBaseRuns : extra === "noball" ? inn.noBallBaseRuns : 0;

  const types = [
    { type: "bowled", label: "Bowled" },
    { type: "caught", label: "Caught" },
    { type: "lbw", label: "LBW" },
    { type: "stumped", label: "Stumped" },
    { type: "hitwicket", label: "Hit wicket" },
    { type: "runout", label: "Run out" }
  ].filter(t => allowed.includes(t.type));

  // Where the wicket was broken -- defaults to the end the out batter
  // started the ball at until the scorer picks one.
  const runoutAt = ui.runoutAt || ui.runoutEnd;
  const runoutSurvivor = ui.runoutEnd === "striker" ? inn.nonStriker : inn.striker;

  const required = isRunout ? match.requireFielderOnRunout : isCaught ? match.requireFielderOnCatch : false;

  return `
    <div class="modal-backdrop with-score">
      ${renderSheetScore(match, inn)}
      <div class="modal" data-keep-scroll="wicket">
        <div class="wicket-modal-head">
          <h2>How out?</h2>
          ${strikerStats ? `<span class="batter">${escapeHtml(inn.striker)} ${strikerStats.runs} (${strikerStats.balls})</span>` : ""}
        </div>
        ${extraLabel ? `
          <div class="freehit-note extra-note"><span class="tag">${extraLabel.toUpperCase()}</span><span class="desc">${extra === "wide" && !inn.freeHit ? "Off a wide: stumped, hit wicket or run out" : "Off a no-ball: only a run out"}. The ${extraLabel.toLowerCase()} still counts (+${extraBase}) and the ball is bowled again.</span></div>
        ` : inn.freeHit ? `
          <div class="freehit-note"><span class="tag">FREE HIT</span><span class="desc">A run out is the only dismissal available</span></div>
        ` : ""}
        <div class="wicket-types${types.length === 1 ? " solo" : ""}">
          ${types.map(t => `<button type="button" data-action="pick-wicket" data-type="${t.type}" class="${selected === t.type ? "active" : ""}">${t.label}</button>`).join("")}
        </div>
        <form id="wicket-fielder-form">
          <div class="form-error"></div>
          ${isRunout ? `
            <div class="section-label">Who's out?</div>
            <div class="end-picker">
              <button type="button" data-action="pick-runout-end" data-end="striker" class="end-tile ${ui.runoutEnd === "striker" ? "active" : ""}">
                <span class="role">Striker</span><span class="n">${escapeHtml(inn.striker)}${strikerStats ? " " + strikerStats.runs : ""}</span>
              </button>
              ${inn.nonStriker ? `<button type="button" data-action="pick-runout-end" data-end="nonStriker" class="end-tile ${ui.runoutEnd === "nonStriker" ? "active" : ""}">
                <span class="role">Non-striker</span><span class="n">${escapeHtml(inn.nonStriker)}${inn.batting.stats[inn.nonStriker] ? " " + inn.batting.stats[inn.nonStriker].runs : ""}</span>
              </button>` : ""}
            </div>
            <div class="section-label">Run out at which end?</div>
            <div class="end-picker">
              ${[["striker", "Keeper's end", "Striker's end"], ["nonStriker", "Bowler's end", "Non-striker's end"]].map(([end, label, sub]) => `
                <button type="button" data-action="pick-runout-at" data-end="${end}" class="end-tile ${runoutAt === end ? "active" : ""}">
                  <span class="role">${sub}</span><span class="n">${label}</span>
                </button>`).join("")}
            </div>
            ${runoutSurvivor ? `<p class="hint">${escapeHtml(runoutSurvivor)} stays at the ${runoutAt === "striker" ? "bowler's" : "keeper's"} end; the new batter comes in at the ${runoutAt === "striker" ? "keeper's" : "bowler's"} end.</p>` : ""}
            <div class="section-label">Runs completed before the run out${extraLabel ? ` (on top of the ${extraLabel.toLowerCase()})` : ""}</div>
            <div class="run-pad small">
              ${[0, 1, 2, 3].map(n => `<button type="button" data-action="runout-runs" data-runs="${n}" class="run-btn ${ui.runoutRuns === n ? "active" : ""}">${n}</button>`).join("")}
            </div>
          ` : ""}
          ${(isRunout || isCaught || isStumped) ? `
            ${match.anonymous ? "" : renderFielderPicker(match, inn, { isCaught, isStumped, required })}
            <div class="sheet-actions">
              <button type="button" data-action="close-wicket-modal" class="ghost">Cancel</button>
              <button type="submit" class="primary danger-confirm">Confirm ${isRunout ? "run out" : "wicket"}</button>
            </div>
          ` : `
            ${!extra && retireAllowed(match) ? `
              <button type="button" data-action="open-retire" data-end="striker" class="extra-wicket-btn retire-btn">
                <span class="main">Retired hurt?</span>
                <span class="sub">Not out, no ball bowled · they can bat again later</span>
              </button>` : ""}
            <div class="sheet-actions"><button type="button" data-action="close-wicket-modal" class="ghost">${extraLabel ? `Back to ${extraLabel.toLowerCase()}` : "Cancel"}</button></div>
          `}
        </form>
      </div>
    </div>
  `;
}

function maybeArchiveCompletedMatch(match){
  // A super over goes into its tied match's entry, never one of its own.
  if (match.superOverOf){ syncSuperOver(match); return; }
  if (match.status === "complete" && !match.archivedId){
    match.motm = pickMatchMOTM(match, pointsPresetFor(match));
    // A finished match that was reopened (or undone past its end) and has now
    // finished again goes back into its own archive entry, not a second one.
    const prevId = match.reopenedFrom && state.matchHistory[match.reopenedFrom] ? match.reopenedFrom : null;
    delete match.reopenedFrom;
    if (prevId){
      match.archivedId = prevId;
      replaceArchivedMatch(prevId, match);
    } else {
      const archived = archiveMatch(match);
      match.archivedId = archived.id;
      if (match.clubId) syncMatchToCloud(match, archived);
    }
    SFX.win();
  }
}

/* Resets everything the wicket sheet keeps between taps (incl. the extra a
   wicket off a wide / no-ball came from). */
function resetWicketUi(){
  ui.wicketFlow = null; ui.wicketExtra = null; ui.runoutRuns = 0; ui.runoutEnd = "striker"; ui.runoutAt = null; ui.wicketFielder = null; ui.wicketFielderPick = null;
}
/* The catch / run-out taker (the keeper, for a stumping): the fielding side
   as one-tap rows under a search box, all shown at once -- tap one
   (ui.wicketFielder, ticked), tap it again to clear it. The box only
   searches: what's typed there is never the fielder by itself (scorers typed
   part of a name, pressed Enter, and "Kus" was credited with the catch).
   Enter puts the keyboard away so a row can be tapped; someone who isn't
   listed comes in through the box's Add button (addTypedFielder), which asks
   like every other typed name (confirmUnlisted). Typing drops a tapped row.
   The box is never `required`: the submit handler checks the preset's rule. */
function fielderChoices(match, inn){
  return {
    names: pickCandidates(match, pickPool(inn.bowlingTeam), "fielder"),
    others: pickCandidates(match, pickPoolOthers(inn.bowlingTeam), "fielder")   // a sub fielder, say
  };
}
function renderFielderPicker(match, inn, { isCaught, isStumped, required }){
  const { names, others } = fielderChoices(match, inn);
  const picked = ui.wicketFielder || "";
  return `
    <div class="fielder-box">
      <div class="fielder-box-head">
        <label for="wicket-fielder">${isStumped ? "KEEPER" : "FIELDER"}</label>
        ${required ? `<span class="required-badge">REQUIRED</span>` : `<span class="muted optional-note">optional</span>`}
        ${picked ? `<span class="fielder-picked">${escapeHtml(liveName(picked))}</span>` : ""}
      </div>
      <div class="pick-search fielder-search">
        <input id="wicket-fielder" name="fielder" maxlength="24" placeholder="${names.length || others.length ? "Search, or type a new name" : "Type a name"}" data-pick-filter data-fielder-search autocomplete="off" autocapitalize="words" enterkeyhint="done">
        <button type="button" data-action="add-fielder" class="primary">Add</button>
      </div>
      <p class="hint pick-none" hidden>Not on the list? Tap Add.</p>
      ${names.length ? `<div class="bowler-pick-list fielder-list">${names.map(n => pickRowHtml(n, "pick-fielder", null, n === picked, "bowler-pick-row fielder-row")).join("")}</div>` : ""}
      ${others.length ? `<div class="section-label">${othersSectionLabel(inn.bowlingTeam)}</div><div class="bowler-pick-list fielder-list">${others.map(n => pickRowHtml(n, "pick-fielder", null, n === picked, "bowler-pick-row fielder-row")).join("")}</div>` : ""}
    </div>`;
}
function pickFielder(name){
  if (!ui.wicketFlow || !name) return;
  ui.wicketFielder = ui.wicketFielder === name ? null : name;
  ui.wicketFielderPick = null;
  const box = document.getElementById("wicket-fielder");
  if (box) box.value = "";   // the whole list again, with the pick ticked
  render();
}
/* The fielder box's Add (and Enter, when there's no list to pick from): the
   typed name becomes the picked fielder -- a listed player typed in full (or
   by nickname / #jersey) is just that player; anyone else is checked for the
   side and asked about first (confirmUnlisted: "Add X?" / "Which X?"), as on
   the pick sheets. Confirm then records the wicket. */
function addTypedFielder(){
  const m = state.match;
  const form = document.getElementById("wicket-fielder-form");
  const box = document.getElementById("wicket-fielder");
  if (!m || !ui.wicketFlow || !form || !box) return;
  const name = resolveTypedName(box.value);
  if (!name){ box.focus(); return; }
  const inn = currentInnings(m);
  const { names, others } = fielderChoices(m, inn);
  const listed = [...names, ...others].find(n => n.toLowerCase() === name.toLowerCase());
  const take = (who, pick) => {
    ui.wicketFielder = who; ui.wicketFielderPick = pick || null;
    const b = document.getElementById("wicket-fielder");
    if (b) b.value = "";   // the whole list again
    render();
  };
  if (listed){ take(listed); return; }
  if (isUnnamedPlayer(name)){ showFormError(form, "That name is kept for unnamed players."); return; }
  const sideConflict = playerSideConflict(m, name, inn.bowlingTeam);
  if (sideConflict){ showFormError(form, sideConflict); return; }
  confirmUnlisted(m, [{ name, teamKey: inn.bowlingTeam }], picks => {
    if (!ui.wicketFlow || state.match !== m) return;   // the sheet closed meanwhile
    take(name, picks[name.toLowerCase()]);
  });
}
/* "+ Add “…”" in a pick-or-add box (renderNameCombo's strictTeam: the
   fielder in Edit ball and Catch up): the typed name, checked for the side
   and asked about like every other typed name (confirmUnlisted), then handed
   to its sheet, which keeps it in its draft as added (fielderNameOk lets it
   through) along with the answer for registerMatchPlayer. */
function comboAddTyped(btn){
  const combo = btn.closest(".combo"), input = combo && combo.querySelector("input[data-strict-team]");
  const form = input && input.closest("form");
  const m = state.match;
  if (!m || !input || !form) return;
  const name = resolveTypedName(input.value);
  if (!name){ input.focus(); return; }
  const team = input.dataset.strictTeam, field = input.name, formId = form.getAttribute("id");
  // Edit ball keeps its typed boxes (and its error) in the draft: read them
  // first, since its error and the question both re-render.
  const be = formId === "ball-edit-form" ? ui.ballEdit : null;
  if (be) readBallEditFielder(be);
  const fail = msg => { if (be){ be.error = msg; render(); } else showFormError(form, msg); };
  if (isUnnamedPlayer(name)){ fail("That name is kept for unnamed players."); return; }
  const conflict = playerSideConflict(m, name, team);
  if (conflict){ fail(conflict); return; }
  if (be) be.error = null; else showFormError(form, "");
  combo.querySelector(".combo-list").hidden = true;
  input.blur();
  confirmUnlisted(m, [{ name, teamKey: team }], picks => {
    if (state.match !== m) return;
    const pick = picks[name.toLowerCase()];
    if (formId === "ball-edit-form") ballEditFielderAdded(name, pick);
    else if (formId === "catch-up-form") catchUpFielderAdded(field, name, pick);
  });
}
/* Enter in the fielder box: never the typed text. With players listed it just
   puts the keyboard away (the rows are what's picked); with nobody listed
   there's nothing to search, so it's Add. */
function fielderBoxEnter(box){
  const sheet = box.closest(".fielder-box");
  if (sheet && sheet.querySelector(".fielder-row")) box.blur();
  else addTypedFielder();
}
function confirmWicket(type){
  const inn = currentInnings(state.match);
  const extra = ui.wicketExtra || undefined;
  if (!wicketTypesFor(inn.freeHit, extra).includes(type)) return;
  pushSnapshot();
  recordBall(inn, { kind: "wicket", wicketType: type, extra });
  afterBall(state.match);
  maybeArchiveCompletedMatch(state.match);
  SFX.wicket(); liveMoment = wicketMoment(inn);
  resetWicketUi(); ui.pendingExtra = null;
  save(); render();
}

function handleWicketFielderSubmit(e){
  e.preventDefault();
  const f = new FormData(e.target);
  // Only a picked player (a tapped row, or one added with Add): the box is a
  // search, so text left in it with nobody picked is a half-finished search
  // (or a name not added yet), never the fielder.
  const fielder = ui.wicketFielder || null;
  const pick = ui.wicketFielderPick || undefined;
  const typed = (f.get("fielder") || "").trim();
  if (!fielder && typed){
    showFormError(e.target, `Pick the ${ui.wicketFlow === "stumped" ? "keeper" : "fielder"} from the list, or tap Add if they're not on it.`); return;
  }
  const match = state.match;
  if (fielder){
    const sideConflict = playerSideConflict(match, fielder, currentInnings(match).bowlingTeam);
    if (sideConflict){ showFormError(e.target, sideConflict); return; }
  }
  if (ui.wicketFlow === "runout"){
    if (match.requireFielderOnRunout && !fielder){ showFormError(e.target, "This preset requires naming the run-out taker."); return; }
    pushSnapshot();
    const inn = currentInnings(match);
    recordBall(inn, { kind: "wicket", wicketType: "runout", runs: ui.runoutRuns, endComingIn: ui.runoutEnd, outEnd: ui.runoutAt || ui.runoutEnd, fielder: fielder || undefined, extra: ui.wicketExtra || undefined });
    if (fielder) registerMatchPlayer(fielder, inn.bowlingTeam, pick);
    afterBall(match);
    maybeArchiveCompletedMatch(match);
    SFX.wicket(); liveMoment = wicketMoment(inn);
    resetWicketUi(); ui.pendingExtra = null;
    save(); render();
  } else if (ui.wicketFlow === "caught" || ui.wicketFlow === "stumped"){
    const type = ui.wicketFlow;
    if (type === "caught" && match.requireFielderOnCatch && !fielder){ showFormError(e.target, "This preset requires naming the catch taker."); return; }
    const inn = currentInnings(match);
    if (!wicketTypesFor(inn.freeHit, ui.wicketExtra || undefined).includes(type)) return;
    pushSnapshot();
    recordBall(inn, { kind: "wicket", wicketType: type, fielder: fielder || undefined, extra: ui.wicketExtra || undefined });
    if (fielder) registerMatchPlayer(fielder, inn.bowlingTeam, pick);
    afterBall(match);
    maybeArchiveCompletedMatch(match);
    SFX.wicket(); liveMoment = wicketMoment(inn);
    resetWicketUi(); ui.pendingExtra = null;
    save(); render();
  }
}

/* --- retiring a batter (retired hurt / retired not out) ---
   Not a dismissal and not a ball: the batter leaves the crease, stays not out
   and can bat again later, carrying on from their score (retireBatter,
   ENGINE; they come back through the new-batsman sheet's "Retired · can bat
   again" rows). ui.retire = { end, reason } while the sheet is open. Opened
   from the wicket sheet ("Retired hurt?") and ⋯ Match options, at any point
   of the live innings -- even while a pick sheet waits, so render() checks
   it before those. Data entry like the wicket sheet: no confirmation, Undo
   walks it back. Not in a "no names" match (the next "Batter N" would fill
   the slot at once, so nobody could come back). */
function retireAllowed(m){
  return !!(m && m.status === "live" && !m.anonymous && canRetireBatter(currentInnings(m)));
}
function openRetire(end){
  const m = state.match;
  if (!retireAllowed(m)) return;
  const inn = currentInnings(m);
  resetWicketUi(); ui.pendingExtra = null; ui.matchMenu = null;
  ui.retire = { end: end && inn[end] ? end : inn.striker ? "striker" : "nonStriker", reason: "hurt" };
  render();
}
function renderRetireModal(inn){
  const r = ui.retire;
  const name = inn[r.end];
  const tile = (end, role) => {
    const n = inn[end];
    if (!n) return "";
    const b = inn.batting.stats[n];
    return `<button type="button" data-action="retire-end" data-end="${end}" class="end-tile ${r.end === end ? "active" : ""}">
      <span class="role">${role} · ${b.runs} (${b.balls})</span><span class="n">${escapeHtml(liveName(n))}</span></button>`;
  };
  const why = [["hurt", "Retired hurt", "INJURED OR ILL"], ["notout", "Retired not out", "ANY OTHER REASON"]];
  return `
    <div class="modal-backdrop with-score">
      ${renderSheetScore(state.match, inn)}
      <div class="modal retire-sheet" data-keep-scroll="retire" role="dialog" aria-modal="true" aria-label="Retire a batter">
        <div class="wicket-modal-head">
          <h2>Retire a batter</h2>
          <span class="n batter">not out · not a wicket</span>
        </div>
        <div class="section-label">Who's leaving the field?</div>
        <div class="end-picker">${tile("striker", "STRIKER")}${tile("nonStriker", "NON-STRIKER")}</div>
        <div class="section-label">Why?</div>
        <div class="end-picker">${why.map(([v, label, sub]) => `
          <button type="button" data-action="retire-reason" data-value="${v}" class="end-tile ${r.reason === v ? "active" : ""}">
            <span class="role">${sub}</span><span class="n">${label}</span></button>`).join("")}</div>
        <p class="hint">They can bat again after the next wicket or retirement.</p>
        <div class="sheet-actions">
          <button type="button" data-action="close-retire" class="ghost">Cancel</button>
          <button type="button" data-action="confirm-retire" class="primary">Retire ${escapeHtml(liveName(name).split(/\s+/)[0])}</button>
        </div>
      </div>
    </div>`;
}
function confirmRetire(){
  const m = state.match, r = ui.retire;
  if (!r || !retireAllowed(m) || !currentInnings(m)[r.end]) return;
  pushSnapshot();
  retireBatter(currentInnings(m), r.end, r.reason);
  ui.retire = null; ui.pickDismissed = null;
  save(); render();
}
