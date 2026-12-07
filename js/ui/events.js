/* Cricket.lk — delegated click/submit/input/change/keyboard listeners.
   Classic script, loaded in order by index.html; all files share one global scope (see CLAUDE.md "Code layout"). */
document.addEventListener("click", (e) => {
  const b = e.target.closest && e.target.closest("[data-action]");
  if (b) noteTrigger(b);
}, true);
document.addEventListener("submit", (e) => { noteTrigger(e.target); e.target.dataset.submitted = "1"; }, true);
// Editing a form again after a failed submit makes it a draft again (see captureFormDrafts).
["input", "change"].forEach(t => document.addEventListener(t, (e) => {
  const f = e.target.closest && e.target.closest("form");
  if (f) delete f.dataset.submitted;
}, true));
document.addEventListener("click", (e) => {
  const btn = e.target.closest("[data-action]");
  if (!btn) return;
  const action = btn.dataset.action;
  // Any nav item tapped inside the side menu closes it -- reuses whatever
  // action the item already dispatches (go-view, go-my-clubs, etc.)
  // rather than needing menu-specific action names.
  if (ui.sideMenuOpen && btn.closest(".side-menu") && action !== "close-side-menu"){
    ui.sideMenuOpen = false;
    // Leaving a match in progress for another view is UI-only (not persisted):
    // render() keeps showing the match until this is cleared, and a reload
    // drops straight back onto it.
    if (state.match && state.match.status !== "complete" && action !== "resume-match") ui.awayFromMatch = true;
  }
  // A club the user only plays for is read only (clubCanEdit, supabase/020).
  if (clubWriteRefused(action)) return;
  if (action === "confirm-ok"){ runConfirm(); return; }
  if (action === "open-sync-sheet"){ ui.syncSheet = true; render(); return; }
  if (action === "close-sync-sheet"){ ui.syncSheet = false; render(); return; }
  if (action === "sync-now"){ retryFailedOps(myOps().filter(o => o.failed).map(o => o.id)); syncNow(); return; }
  if (action === "sync-retry"){ retryFailedOps([btn.dataset.id]); return; }
  if (action === "sync-discard"){
    const op = myOps().find(o => o.id === btn.dataset.id);
    if (!op) return;
    askConfirm({
      title: "Discard this change?", icon: "🗑",
      body: `<p><b>${escapeHtml(describeOp(op))}</b> will never reach the cloud. It's removed from this device's sync queue${op.kind === "match" ? " (the match stays in this device's history)" : ""}.</p>`,
      confirmLabel: "Discard",
      onConfirm: () => { discardOp(op.id); }
    });
    return;
  }
  if (action === "confirm-cancel"){ cancelConfirm(); return; }
  if (action === "confirm-pick"){ if (ui.confirm && !ui.confirm.busy){ ui.confirm.choice = btn.dataset.value; ui.confirm.error = null; render(); } return; }
  if ((action === "ball" || action === "toggle-extra" || action === "open-wicket") && reopenPick()) return;
  if (action === "ball") handleBallClick(parseInt(btn.dataset.runs, 10));
  else if (action === "dismiss-pick") dismissPick();
  else if (action === "reopen-pick") reopenPick();
  else if (action === "end-innings") handleEndInnings();
  else if (action === "toggle-extra"){ ui.pendingExtra = btn.dataset.extra; ui.moreRunsKind = null; render(); }
  else if (action === "close-extra"){ ui.pendingExtra = null; ui.moreRunsKind = null; render(); }
  else if (action === "more-runs-kind"){ ui.moreRunsKind = btn.dataset.tab; render(); }
  else if (action === "open-wicket"){ ui.wicketFlow = "menu"; render(); }
  // Off a wide / no-ball, closing goes back to that extra's runs sheet (ui.pendingExtra stays).
  else if (action === "close-wicket-modal"){ resetWicketUi(); render(); }
  else if (action === "wicket-on-extra" && (ui.pendingExtra === "wide" || ui.pendingExtra === "noball")){ ui.wicketExtra = ui.pendingExtra; ui.wicketFlow = "menu"; render(); }
  else if (action === "swap-strike") handleSwapStrike();
  else if (action === "open-retire") openRetire(btn.dataset.end);
  else if (action === "retire-end"){ if (ui.retire){ ui.retire.end = btn.dataset.end; render(); } }
  else if (action === "retire-reason"){ if (ui.retire){ ui.retire.reason = btn.dataset.value; render(); } }
  else if (action === "confirm-retire") confirmRetire();
  else if (action === "close-retire"){ ui.retire = null; render(); }
  else if (action === "open-edit-balls") openEditBalls();
  else if (action === "edit-ball") openBallEdit(parseInt(btn.dataset.inn, 10), parseInt(btn.dataset.seq, 10), btn.dataset.label);
  else if (action === "ball-edit-set") ballEditSet(btn.dataset.field, btn.dataset.value);
  else if (action === "ball-edit-mode") ballEditMode(btn.dataset.value);
  else if (action === "ball-edit-fill") ballEditFill(btn.dataset.value);
  else if (action === "add-ball") openAddBall(parseInt(btn.dataset.inn, 10), parseInt(btn.dataset.seq, 10), btn.dataset.where, btn.dataset.label);
  else if (action === "close-ball-edit") closeBallEdit();
  else if (action === "open-score-set") openScoreSet();
  else if (action === "close-score-set") closeScoreSet();
  else if (action === "pick-runout-end"){ ui.runoutEnd = btn.dataset.end; render(); }
  else if (action === "pick-runout-at"){ ui.runoutAt = btn.dataset.end; render(); }
  // One-tap rows on the pick sheets go through the same checks as a typed name.
  else if (action === "pick-bowler"){ submitNewBowler(btn.dataset.name, btn.closest(".modal").querySelector("form")); }
  else if (action === "pick-batter"){ submitNewBatsman(btn.dataset.name, btn.closest(".modal").querySelector("form")); }
  else if (action === "pick-unnamed") pickUnnamed();
  else if (action === "name-later") openNameLater(btn.dataset.name);
  // A wrong player picked: tap their name, pick who it really was.
  else if (action === "replace-pick") openReplacePick(parseInt(btn.dataset.inn, 10), btn.dataset.role, btn.dataset.name);
  else if (action === "replace-pick-to") askReplacePick(btn.dataset.name, btn.closest(".modal").querySelector("form"));
  else if (action === "replace-pick-over") toggleReplaceOver(parseInt(btn.dataset.key, 10));
  else if (action === "close-replace-pick") closeReplacePick();
  else if (action === "open-replace-chooser") openReplaceChooser();
  // Opening sheet: slot tiles + one list (setOpeningPick fills the slot being picked).
  else if (action === "opening-slot") setOpeningSlot(btn.dataset.slot);
  else if (action === "opening-pick") setOpeningPick(btn.dataset.name);
  else if (action === "opening-use") useOpeningTyped();
  else if (action === "pick-fielder") pickFielder(btn.dataset.name);
  else if (action === "add-fielder") addTypedFielder();
  else if (action === "combo-add") comboAddTyped(btn);
  else if (action === "bat-alone") handleBatAlone();
  else if (action === "all-out") handleAllOut();
  else if (action === "bat-alone-instead") askBatAloneInstead(btn.dataset.name);
  else if (action === "name-later-pick") saveNameLater(btn.dataset.name, btn.closest(".modal").querySelector("form"));
  else if (action === "close-name-later") closeNameLater();
  else if (action === "combo-pick"){
    const combo = btn.closest(".combo"), input = combo && combo.querySelector("input");
    if (input){
      input.value = btn.dataset.name;
      combo.querySelector(".combo-list").hidden = true;
      const form = btn.closest("form"); if (form) showFormError(form, "");
      // A name was picked, so typing is done: drop focus to close the phone keyboard.
      input.blur();
    }
  }  else if (action === "pick-wicket"){
    if (WICKET_FIELDER_TYPES.includes(btn.dataset.type)){ ui.wicketFlow = btn.dataset.type; render(); }
    else confirmWicket(btn.dataset.type);
  }
  else if (action === "runout-runs"){ ui.runoutRuns = parseInt(btn.dataset.runs, 10); render(); }
  else if (action === "resume-match"){ ui.awayFromMatch = false; render(); }
  else if (action === "open-forfeit") askForfeit();
  else if (action === "change-forfeit") askChangeForfeit();
  else if (action === "open-match-menu"){ ui.matchMenu = "menu"; ui.squadError = null; render(); }
  else if (action === "match-menu-view"){ ui.matchMenu = btn.dataset.view; ui.squadError = null; render(); }
  else if (action === "close-match-menu"){ ui.matchMenu = null; ui.squadError = null; render(); }
  else if (action === "open-catch-up") openCatchUp();
  else if (action === "close-catch-up") closeCatchUp();
  else if (action === "catch-up-add") catchUpAddRow(btn.dataset.kind);
  else if (action === "catch-up-remove") catchUpRemoveRow(btn.dataset.kind, parseInt(btn.dataset.i, 10));
  else if (action === "swap-toss") askSwapToss();
  else if (action === "ask-cancel-match") askCancelMatch();
  else if (action === "move-squad-player"){
    const err = moveSquadPlayer(state.match, btn.dataset.name);
    ui.squadError = err;
    if (!err) save();
    render();
  }
  else if (action === "undo") handleUndo();
  else if (action === "reopen-innings") askReopenInnings(parseInt(btn.dataset.inn, 10));
  else if (action === "toggle-scorecard"){ ui.showFullScorecard = !ui.showFullScorecard; ui.scorecard = null; render(); } // Result's condensed/full cards
  else if (action === "open-live-scorecard" && state.match){ ui.liveScorecard = state.match.status; ui.scorecard = null; render(); }
  else if (action === "scorecard-inn"){ ui.scorecard = Object.assign({}, ui.scorecard, { inn: parseInt(btn.dataset.tab, 10) }); render(); }
  else if (action === "scorecard-mode"){ ui.scorecard = Object.assign({}, ui.scorecard, { mode: btn.dataset.tab }); render(); }
  else if (action === "profile-tab" && ui.profile){ ui.profile.tab = btn.dataset.tab; render(); }
  else if (action === "toggle-team-card"){ ui.expandedTeamId = ui.expandedTeamId === btn.dataset.id ? null : btn.dataset.id; render(); }
  else if (action === "stats-tab"){ ui.statsTab = btn.dataset.tab; render(); }
  // Records: a section at a time; the honours board's long lists in full.
  else if (action === "records-tab"){ ui.recordsTab = btn.dataset.tab; render(); }
  else if (action === "open-record"){ ui.recordSheet = { view: state.view, key: btn.dataset.key }; render(); }
  else if (action === "close-record-sheet"){ ui.recordSheet = null; render(); }
  // A player's history: a milestone opens to what led to it; match-ups sort two ways.
  else if (action === "milestone-open"){
    const target = ui.playerStats || ui.profile;
    if (target){ const i = parseInt(btn.dataset.i, 10); target.more = Object.assign({}, target.more, { ms: target.more && target.more.ms === i ? null : i }); render(); }
  }
  else if (action === "matchup-sort"){
    const target = ui.playerStats || ui.profile;
    if (target){ target.more = Object.assign({}, target.more, { ["mu_" + btn.dataset.list]: btn.dataset.mode }); render(); }
  }
  else if (action === "honours-all"){ ui.honoursAll = Object.assign({}, ui.honoursAll, { [btn.dataset.tab]: true }); render(); }
  // A player's sheet: all milestones / match-ups, compare with someone, a year in review.
  else if (action === "history-more"){
    const target = ui.playerStats || ui.profile;
    if (target){ target.more = Object.assign({}, target.more, { [btn.dataset.what]: true }); render(); }
  }
  else if (action === "player-compare") openPlayerCompare();
  else if (action === "player-compare-pick") pickPlayerCompare(btn.dataset.key);
  else if (action === "player-compare-close") closePlayerCompare();
  else if (action === "player-year") openYearReview(btn.dataset.year);
  else if (action === "profile-career-scope" && ui.profile){ ui.profile.careerScope = btn.dataset.tab; ui.profile.more = Object.assign({}, ui.profile.more, { ms: null }); render(); }
  // CSV of the leaderboard on screen, or of every match it counts.
  else if (action === "export-csv") askExportCsv(btn.dataset.table);
  // Settings: back up this phone's guest data, or bring a backup back.
  else if (action === "backup-save") saveGuestBackup();
  else if (action === "backup-restore"){ const input = document.getElementById("backup-file"); if (input) input.click(); }
  // The leaderboards' period: All time / Yearly / Monthly, and ‹ › between them (statsPeriodFor).
  else if (action === "stats-period"){ ui.statsPeriod = { kind: btn.dataset.kind, key: btn.dataset.key || null, near: btn.dataset.near || null }; render(); }
  // A column head: sort by it, best-first; again flips it. The table keeps
  // its sideways scroll across the re-render.
  else if (action === "stats-sort"){
    const table = btn.dataset.table, key = btn.dataset.key;
    const col = LEADERBOARD_COLUMNS[table].find(c => c.key === key), cur = leaderboardSort(table);
    ui.statsSort[table] = { key, dir: cur.key === key ? (cur.dir === "asc" ? "desc" : "asc") : col.best || "desc" };
    const left = (btn.closest(".table-scroll") || {}).scrollLeft || 0;
    render();
    const scroller = document.querySelector(".leaderboard .table-scroll");
    if (scroller) scroller.scrollLeft = left;
  }
  else if (action === "open-match-detail") openMatchDetail(btn.dataset.id);
  else if (action === "close-match-detail"){ ui.matchDetail = null; render(); }
  else if (action === "edit-archived-match") openMatchFromHistory(btn.dataset.id);
  else if (action === "start-super-over") startSuperOver(btn.dataset.id || null);
  else if (action === "close-live-scorecard"){ ui.liveScorecard = false; render(); }
  else if (action === "start-second-innings"){ pushSnapshot(); startSecondInnings(state.match); save(); render(); }
  else if (action === "share-image") openSharePreview("scorecard");
  else if (action === "share-match-detail" && ui.matchDetail) openSharePreview("scorecard", ui.matchDetail.match);
  else if (action === "export-pdf-detail" && ui.matchDetail) exportPdf(ui.matchDetail.match);
  else if (action === "open-tutorial"){ save(); location.href = "tutorial.html"; }
  else if (action === "share-theme" && ui.sharePreview){ ui.sharePreview.theme = btn.dataset.tab; ui.sharePreview.url = null; render(); buildSharePreview(); }
  else if (action === "share-send") shareFromPreview();
  else if (action === "share-save") saveFromPreview();
  else if (action === "close-share-preview") closeSharePreview();
  else if (action === "export-pdf") exportPdf();
  else if (action === "finish-match") leaveMatch();
  else if (action === "toggle-nicknames"){ state.useNicknames = !state.useNicknames; save(); render(); }
  else if (action === "toggle-sound"){
    state.soundEnabled = !state.soundEnabled;
    save(); render();
    if (state.soundEnabled) SFX.tap();
  }
  else if (action === "go-view"){
    // goToView self-heals ui.club etc. (render() loads whatever the screen
    // needs). The on-screen back bar behaves like the phone's back: asks
    // before dropping typed input, and doesn't add the screen it leaves to
    // the back stack.
    const view = btn.dataset.view;
    if (btn.classList.contains("back-bar")) leaveScreen(() => backBarTo(view));
    else goToView(view);
  }
  // Account's "Player profile" card reloads each time, so an approved claim shows up.
  else if (action === "go-account"){ if (session) ui.identity = null; state.view = session ? "account" : "signIn"; render(); }
  else if (action === "open-my-profile" && ui.identity){
    const mine = ui.identity.myPlayer || (ui.identity.pendingClaim && { id: ui.identity.pendingClaim.player_id, name: ui.identity.pendingClaim.name });
    if (!mine) return;
    openPlayerProfile("premier", mine.id, mine.name);
    ui.profile.from = "account";
    state.view = "playerProfile"; render(); // render() loads it (loadPlayerProfile)
  }
  else if (action === "find-my-profile"){ ui.premierPlayerQuery = ""; state.view = "premierPlayers"; render(); } // render() loads it
  // A profile's "Sign in to claim": back to that profile once signed in (completeSignIn).
  else if (action === "sign-in-to-claim" && ui.profile){
    ui.afterSignIn = { id: ui.profile.id, name: ui.profile.name };
    state.view = "signIn"; render();
  }
  else if (action === "share-player-link"){ askSharePlayerLink(); }
  else if (action === "sign-out"){ handleSignOut(); }
  else if (action === "auth-mail-send"){ sendAuthMail(); }                // queued sign-up/resend: try now
  else if (action === "auth-mail-cancel"){ cancelAuthMail(); render(); }
  else if (action === "auth-notice-dismiss"){ authNotice = null; render(); } // the "email confirmed" / "link didn't work" card
  else if (action === "cancel-club-invite"){ handleCancelClubInvite(btn.dataset.id); }
  else if (action === "go-admin-portal"){ location.href = "admin.html"; } // platform admins only; admin.html re-checks server-side
  else if (action === "go-premier"){ state.view = "premier"; render(); } // render() loads it
  else if (action === "open-side-menu"){ ui.sideMenuOpen = true; render(); }
  else if (action === "close-side-menu"){ ui.sideMenuOpen = false; render(); }
  else if (action === "pick-theme"){ state.themeId = btn.dataset.id; applyTheme(); save(); render(); }
  else if (action === "go-match-setup"){ ui.matchSetupPresetId = null; ui.clubMatchSetupType = null; state.view = "matchSetup"; render(); }
  else if (action === "go-my-clubs"){ state.view = "myClubs"; render(); } // render() loads it
  else if (action === "open-club"){
    // A club has no dashboard of its own: it's Home, acting as that club.
    state.activeClubId = btn.dataset.id; state.view = "home"; save(); render(); // render() loads it
  }
  else if (action === "open-player-stats") openPlayerStats(btn.dataset.key, null, btn.dataset.name);
  else if (action === "close-player-stats") closePlayerStats();
  // "My profile" on the player stats sheet or a tournament's My stats tab:
  // the full profile, its back bar returning to the screen it came from.
  else if (action === "open-my-profile-from-stats"){
    const self = myPlayerSelf();
    if (!self) return;
    const from = { view: state.view, label: btn.dataset.title || "Back" };
    ui.playerStats = null;
    openPlayerProfile("premier", self.id, self.name);
    ui.profile.from = from;
    state.view = "playerProfile"; render(); // render() loads it (loadPlayerProfile)
  }
  else if (action === "open-player-profile"){
    openPlayerProfile(btn.dataset.scope, btn.dataset.id, btn.dataset.name);
    state.view = "playerProfile"; render(); // render() loads it (loadPlayerProfile)
  }
  else if (action === "clear-photo"){
    const field = btn.closest(".photo-field");
    const preview = field && field.querySelector(".photo-preview");
    if (!field) return;
    field.querySelector('input[name="photo"]').value = "";
    if (preview) preview.outerHTML = `<div class="avatar-badge photo-preview">${escapeHtml(field.dataset.initial || "?")}</div>`;
  }
  else if (action === "edit-player-profile"){ ui.playerModal = { kind: "edit" }; ui.profile.message = null; render(); }
  else if (action === "open-club-add-player"){ ui.playerModal = { kind: "add" }; ui.clubAddMessage = null; render(); }
  else if (action === "close-player-modal"){ ui.playerModal = null; render(); }
  else if (action === "add-existing-club-player"){
    const form = btn.closest("form");
    btn.disabled = true;
    addExistingPlayerToClub(ui.currentClubId, btn.dataset.id, btn.dataset.name).then(r => {
      if (r.error){ btn.disabled = false; if (form) showFormError(form, r.error); return; }
      ui.playerModal = null;
      ui.clubAddMessage = `${btn.dataset.name} added to the club from the platform.`;
      render();
      fetchClubDetail(ui.currentClubId).then(render);
    });
  }
  else if (action === "ask-remove-club-player") askRemoveClubPlayer(btn.dataset.id, btn.dataset.name);
  else if (action === "go-club-view"){
    ui.currentClubId = state.activeClubId; ui.editingClubMatchPreset = null; ui.editingClubTournamentPreset = null; ui.clubInviteMessage = null;
    state.view = btn.dataset.view; render();
  }
  else if (action === "go-club-match-setup"){
    // Reached from Home's quick-action cards -- ui.currentClubId here
    // always follows the switcher (state.activeClubId), not whatever
    // club page (if any) was last viewed.
    ui.currentClubId = state.activeClubId;
    ui.matchSetupPresetId = null; ui.clubMatchSetupType = btn.dataset.type; state.view = "matchSetup"; render();
  }
  else if (action === "go-club-tournament-setup"){
    ui.currentClubId = state.activeClubId;
    ui.clubTournamentSetupPresetId = null; ui.clubTournamentSetupName = null; state.view = "clubTournamentSetup"; render();
  }
  else if (action === "pick-club-tournament-preset"){
    // Keep whatever is in the name box -- the re-render would otherwise reset it to today's date.
    const nameInput = btn.form && btn.form.elements.namedItem("name");
    if (nameInput) ui.clubTournamentSetupName = nameInput.value;
    ui.clubTournamentSetupPresetId = btn.dataset.id; render();
  }
  else if (action === "open-club-tournament"){
    // Its club is the one whose list it was in (Home acting as that club) -- not
    // whichever club screen was open last: the "Acting as" switch doesn't change
    // ui.currentClubId. render() checks it against the tournament once loaded.
    if (btn.dataset.club) ui.currentClubId = btn.dataset.club;
    ui.currentTournamentId = btn.dataset.id; ui.clubTournament = null; ui.tournamentTeamEdit = null; ui.tournamentTeamError = null; ui.tournamentTab = null; ui.expandedTeamId = null; state.view = "clubTournamentDashboard"; render(); // render() loads it
  }
  else if (action === "new-tournament-team" && ui.clubTournament){
    const teams = ui.clubTournament.teams, n = teams.length;
    const visiting = btn.dataset.visiting === "1";
    const taken = name => teams.some(t => t.name.toLowerCase() === name.toLowerCase());
    let name = n < 26 ? `Team ${String.fromCharCode(65 + n)}` : "";
    if (visiting){ name = "Visitors"; for (let i = 2; taken(name) && i < 100; i++) name = `Visitors ${i}`; }
    ui.tournamentTeamEdit = teamEditState(null, name, [], visiting);
    render();
  }
  else if (action === "edit-tournament-team" && ui.clubTournament){
    const team = ui.clubTournament.teams.find(t => t.id === btn.dataset.id);
    if (team){ ui.tournamentTeamEdit = teamEditState(team.id, team.name, team.players.map(p => p.id), team.visiting); render(); }
  }
  else if (action === "cancel-tournament-team") closeTeamEdit();
  else if (action === "team-builder-toggle" && ui.tournamentTeamEdit){
    const edit = ui.tournamentTeamEdit, id = btn.dataset.id;
    if (!edit.playerIds.includes(id) && btn.dataset.free === "0"){ askMoveBuilderPlayer(id); return; }
    edit.playerIds = edit.playerIds.includes(id) ? edit.playerIds.filter(x => x !== id) : [...edit.playerIds, id];
    edit.notice = null;
    render();
  }
  else if (action === "team-builder-add-free" && ui.tournamentTeamEdit){
    // Adds the free (not-on-another-team) rows the search currently shows.
    const form = btn.closest("form");
    const ids = [...form.querySelectorAll('.pick-row[data-free="1"]:not([hidden])')].map(el => el.dataset.id);
    const edit = ui.tournamentTeamEdit;
    edit.playerIds = [...edit.playerIds, ...ids.filter(id => !edit.playerIds.includes(id))];
    render();
  }
  else if (action === "quick-split-teams") quickSplitTeams();
  else if (action === "team-builder-add-new" && ui.tournamentTeamEdit) askAddBuilderPlayer();
  else if (action === "delete-tournament-team" && ui.clubTournament) askDeleteTournamentTeam(btn.dataset.id);
  else if (action === "go-club-tournament-match-setup"){
    ui.matchSetupPresetId = null; ui.clubMatchSetupType = "tournament"; state.view = "matchSetup"; render();
  }
  else if (action === "open-claim-form"){ ui.profile.claiming = true; ui.profile.merging = false; ui.profile.message = null; render(); }
  else if (action === "open-merge-form"){ ui.profile.merging = true; ui.profile.claiming = false; ui.profile.message = null; render(); }
  else if (action === "close-ownership-form"){ ui.profile.claiming = false; ui.profile.merging = false; render(); }
  else if (action === "unclaim-profile") askUnclaimProfile();
  else if (action === "withdraw-request") askWithdrawRequest(btn.dataset.kind, btn.dataset.id);
  else if (action === "approve-merge" || action === "reject-merge"){
    (action === "approve-merge" ? approveMergeRequest : rejectMergeRequest)(btn.dataset.id).then(result => {
      ui.claimMessage = result && result.error ? result.error : (action === "approve-merge" ? "Merged." : "Rejected.");
      fetchPremierData().then(render);
    });
  }
  else if (action === "approve-claim"){
    approveClaimRequest(btn.dataset.id).then(result => {
      ui.claimMessage = result && result.error ? result.error : "Approved.";
      fetchPremierData().then(render);
    });
  }
  else if (action === "reject-claim"){
    rejectClaimRequest(btn.dataset.id).then(result => {
      ui.claimMessage = result && result.error ? result.error : "Rejected.";
      fetchPremierData().then(render);
    });
  }
  else if (action === "go-tournament-setup"){ ui.tournamentSetupPresetId = null; ui.tournamentSetupTeamIds = []; state.view = "tournamentSetup"; render(); }
  else if (action === "preset-info"){ togglePresetInfo(btn); }
  else if (action === "preset-info-close"){ ui.presetInfo = null; render(); }
  else if (action === "pick-match-preset"){ ui.matchSetupPresetId = btn.dataset.id; render(); }
  else if (action === "pick-tournament-preset"){ ui.tournamentSetupPresetId = btn.dataset.id; render(); }
  else if (action === "open-tournament"){ state.activeTournamentId = btn.dataset.id; state.view = "tournamentDashboard"; ui.tournamentTab = null; ui.expandedTeamId = null; render(); }
  else if (action === "switch-tournament-tab"){ ui.tournamentTab = btn.dataset.tab; render(); }
  else if (action === "open-result-entry"){ ui.resultEntry = { view: state.view }; render(); }
  else if (action === "close-result-entry") closeTopOverlay();   // asks first if scores were typed
  else if (action === "end-tournament") askEndTournament();
  else if (action === "reopen-tournament") askReopenTournament();
  else if (action === "delete-tournament") askDeleteTournament();
  else if (action === "delete-club-match") askDeleteClubMatch();
  else if (action === "restore-trash") askRestoreTrash(btn.dataset.id);
  else if (action === "share-tournament") shareTournamentResults();
  else if (action === "share-tournament-link") askShareTournamentLink();
  // From the share sheet: the public page as anyone with the link sees it, loaded fresh.
  else if (action === "open-public-tournament"){ ui.confirm = null; openPublicTournament(btn.dataset.id); ui.publicTournament = null; state.view = "publicTournament"; render(); }
  else if (action === "refresh-public-tournament" && ui.publicTournamentId) loadPublicTournament(ui.publicTournamentId);
  else if (action === "manage-public-tournament") openPublicInClub();
  else if (action === "select-team"){ ui.selectedTeamId = btn.dataset.id; render(); }
  else if (action === "delete-team"){
    const id = btn.dataset.id, team = state.teams[id];
    askConfirm({
      title: `Delete ${team ? team.name : "this team"}?`, icon: "🗑",
      body: `<p>The team is removed from this device. Its players stay in your players list, and past match history is unaffected.</p>`,
      confirmLabel: "Delete team",
      onConfirm: () => { deleteTeam(id); if (ui.selectedTeamId === id) ui.selectedTeamId = null; save(); }
    });
  }
  else if (action === "remove-player"){ removePlayerFromTeam(btn.dataset.team, btn.dataset.player); save(); render(); }
  else if (action === "delete-player"){
    const id = btn.dataset.id, pl = state.players[id];
    askConfirm({
      title: `Delete ${pl ? pl.name : "this player"}?`, icon: "🗑",
      body: `<p>They're removed from every team on this device. Past match history is unaffected.</p>`,
      confirmLabel: "Delete player",
      onConfirm: () => { deletePlayer(id); save(); }
    });
  }
  else if (action === "move-player"){
    const row = btn.closest(".roster-row");
    const toId = row.querySelector('[data-role="move-target"]').value;
    movePlayerToTeam(btn.dataset.player, btn.dataset.from, toId);
    save(); render();
  }
  else if (action === "switch-presets-tab"){ ui.presetsTab = btn.dataset.tab; ui.editingMatchPreset = null; ui.editingTournamentPreset = null; ui.editingPointsPreset = null; render(); }
  else if (action === "new-match-preset"){ ui.editingMatchPreset = {}; render(); }
  else if (action === "edit-match-preset"){ ui.editingMatchPreset = Object.assign({}, state.matchPresets[btn.dataset.id]); render(); }
  else if (action === "delete-match-preset"){
    const id = btn.dataset.id, pr = state.matchPresets[id];
    askConfirm({
      title: pr ? `Delete the ${pr.name} preset?` : "Delete this preset?", icon: "🗑",
      body: `<p>Matches already played keep their conditions. Tournament presets that use it will need a new match preset.</p>`,
      confirmLabel: "Delete preset",
      onConfirm: () => { deleteMatchPreset(id); save(); }
    });
  }
  else if (action === "new-tournament-preset"){ ui.editingTournamentPreset = {}; render(); }
  else if (action === "edit-tournament-preset"){ ui.editingTournamentPreset = Object.assign({}, state.tournamentPresets[btn.dataset.id]); render(); }
  else if (action === "delete-tournament-preset"){
    const id = btn.dataset.id, pr = state.tournamentPresets[id];
    askConfirm({
      title: pr ? `Delete the ${pr.name} preset?` : "Delete this preset?", icon: "🗑",
      body: `<p>Existing tournaments keep their settings.</p>`,
      confirmLabel: "Delete preset",
      onConfirm: () => { deleteTournamentPreset(id); save(); }
    });
  }
  else if (action === "cancel-preset-edit"){ ui.editingMatchPreset = null; ui.editingTournamentPreset = null; ui.editingPointsPreset = null; render(); }
  // MVP points presets: a new one starts from the built-in default's numbers.
  else if (action === "new-points-preset"){ ui.editingPointsPreset = Object.assign(JSON.parse(JSON.stringify(DEFAULT_POINTS_PRESETS[0])), { id: null, name: "" }); render(); }
  else if (action === "edit-points-preset"){ ui.editingPointsPreset = JSON.parse(JSON.stringify(state.pointsPresets[btn.dataset.id])); render(); }
  else if (action === "use-points-preset"){ state.pointsPresetId = btn.dataset.id; save(); render(); }
  else if (action === "delete-points-preset"){
    const id = btn.dataset.id, pr = state.pointsPresets[id];
    const inUse = guestPointsPreset().id === id;
    askConfirm({
      title: pr ? `Delete the ${pr.name} points?` : "Delete this preset?", icon: "🗑",
      body: `<p>${inUse ? "It's the one in use: stats will be counted with another preset. " : ""}Players of the match already given stay.</p>`,
      confirmLabel: "Delete preset",
      onConfirm: () => { deletePointsPreset(id); save(); }
    });
  }
  // "Fill in from" a built-in: its numbers into the open editor (guest or club),
  // keeping the preset's own id, name (if it has one yet) and in-use flag.
  else if (action === "points-template"){
    const key = btn.dataset.club ? "editingClubPointsPreset" : "editingPointsPreset";
    const cur = ui[key] || {}, tpl = DEFAULT_POINTS_PRESETS.find(t => t.id === btn.dataset.id);
    const typedName = (document.querySelector(`#${btn.dataset.club ? "club-" : ""}points-preset-form input[name="name"]`) || {}).value;
    if (tpl) ui[key] = Object.assign(JSON.parse(JSON.stringify(tpl)), { id: cur.id || null, name: (typedName || "").trim() || cur.name || tpl.name, inUse: cur.inUse });
    render();
  }
  // A row added to or taken from one of the editor's lists (milestones,
  // wicket hauls, rate bands; guest or club): the form as typed becomes the
  // draft first, so nothing typed is lost when it's drawn again.
  else if (action === "points-row-add" || action === "points-row-remove"){
    const key = btn.dataset.club ? "editingClubPointsPreset" : "editingPointsPreset";
    const form = btn.closest("form"), list = btn.dataset.list, cfg = POINTS_ROW_LISTS[list];
    if (!form || !ui[key] || !cfg) return;
    const draft = Object.assign(parsePointsPresetForm(new FormData(form), true), { id: ui[key].id || null, inUse: ui[key].inUse });
    const rows = cfg.band ? draft[list].bands : draft[list];
    if (action === "points-row-add") rows.push(cfg.band ? { from: null, below: null, pts: null } : { at: null, pts: null });
    else rows.splice(Number(btn.dataset.i), 1);
    form.dataset.submitted = "1"; // the draft carries the values now, not captureFormDrafts
    ui[key] = draft;
    render();
  }
  else if (action === "club-new-match-preset"){ ui.editingClubMatchPreset = {}; render(); }
  else if (action === "club-edit-match-preset"){ ui.editingClubMatchPreset = Object.assign({}, clubPresetList("match", ui.currentClubId).find(p => p.id === btn.dataset.id)); render(); }
  else if (action === "club-delete-match-preset" || action === "club-delete-tournament-preset" || action === "club-delete-points-preset"){
    const clubId = ui.currentClubId, id = btn.dataset.id;
    const kind = action === "club-delete-match-preset" ? "match" : action === "club-delete-points-preset" ? "points" : "tournament";
    const pr = clubPresetList(kind, clubId).find(p => p.id === id);
    const inUse = kind === "points" && clubPointsPreset(clubId).id === id;
    askConfirm({
      title: pr ? `Delete the ${pr.name} preset?` : "Delete this preset?", icon: "🗑",
      body: kind === "points"
        ? `<p>It's removed for everyone in ${escapeHtml(currentClubName() || "this club")}. ${inUse ? "It's the one in use: club stats will be counted with another preset. " : ""}Players of the match already given stay.</p>`
        : `<p>It's removed for everyone in ${escapeHtml(currentClubName() || "this club")}. Matches already played keep their conditions.</p>`,
      confirmLabel: "Delete preset", busyLabel: "Deleting…",
      onConfirm: () => deleteClubPreset(clubId, id).then(r => {
        if (r && r.error) return r;
        fetchClubDetail(clubId).then(render);
      })
    });
  }
  else if (action === "club-new-tournament-preset"){ ui.editingClubTournamentPreset = {}; render(); }
  else if (action === "club-edit-tournament-preset"){ ui.editingClubTournamentPreset = Object.assign({}, clubPresetList("tournament", ui.currentClubId).find(p => p.id === btn.dataset.id)); render(); }
  else if (action === "club-cancel-preset-edit"){ ui.editingClubMatchPreset = null; ui.editingClubTournamentPreset = null; ui.editingClubPointsPreset = null; render(); }
  else if (action === "club-new-points-preset"){ ui.editingClubPointsPreset = Object.assign(JSON.parse(JSON.stringify(DEFAULT_POINTS_PRESETS[0])), { id: null, name: "" }); render(); }
  else if (action === "club-edit-points-preset"){ ui.editingClubPointsPreset = JSON.parse(JSON.stringify(clubPresetList("points", ui.currentClubId).find(p => p.id === btn.dataset.id) || {})); render(); }
  else if (action === "club-use-points-preset"){
    const clubId = ui.currentClubId;
    useClubPointsPreset(clubId, btn.dataset.id).then(r => {
      if (r && r.error){ ui.clubPresetMessage = r.error; render(); return; }
      ui.clubPresetMessage = null;
      fetchClubDetail(clubId).then(render);
    });
  }
});

document.addEventListener("submit", (e) => {
  // getAttribute, not .id: the preset forms contain a hidden <input name="id">,
  // which shadows the form's own `id` property (form.id would be that input),
  // so the dispatch below never matched and the browser did a native GET
  // submit -- reloading the page and saving nothing.
  const id = e.target.getAttribute("id");
  if (id === "match-setup-form") handleMatchSetupSubmit(e);
  else if (id === "opening-form") handleOpeningSubmit(e);
  else if (id === "squad-add-form") handleSquadAddSubmit(e);
  else if (id === "catch-up-form") handleCatchUpSubmit(e);
  else if (id === "new-batsman-form") handleNewBatsmanSubmit(e);
  else if (id === "new-bowler-form") handleNewBowlerSubmit(e);
  else if (id === "name-later-form") handleNameLaterSubmit(e);
  else if (id === "wicket-fielder-form") handleWicketFielderSubmit(e);
  else if (id === "motm-form") handleMotmSubmit(e);
  else if (id === "ball-edit-form"){ e.preventDefault(); ballEditSave(); }
  else if (id === "score-set-form"){ e.preventDefault(); scoreSetSave(); }
  else if (id === "tournament-setup-form") handleTournamentSetupSubmit(e);
  else if (id === "tournament-start-match-form") handleTournamentStartMatchSubmit(e);
  else if (id === "result-entry-form") handleResultEntrySubmit(e);
  else if (id === "new-team-form") handleNewTeamSubmit(e);
  else if (id === "add-player-form") handleAddPlayerSubmit(e);
  else if (id === "add-global-player-form") handleAddGlobalPlayerSubmit(e);
  else if (id === "match-preset-form") handleMatchPresetSubmit(e);
  else if (id === "tournament-preset-form") handleTournamentPresetSubmit(e);
  else if (id === "club-match-preset-form") handleClubMatchPresetSubmit(e);
  else if (id === "player-profile-form") handlePlayerProfileSubmit(e);
  else if (id === "club-tournament-preset-form") handleClubTournamentPresetSubmit(e);
  else if (id === "points-preset-form") handlePointsPresetSubmit(e);
  else if (id === "club-points-preset-form") handleClubPointsPresetSubmit(e);
  else if (id === "sign-in-form") handleSignInSubmit(e);
  else if (id === "sign-up-form") handleSignUpSubmit(e);
  else if (id === "create-club-form") handleCreateClubSubmit(e);
  else if (id === "replace-pick-form") handleReplacePickSubmit(e);
  else if (id === "club-add-player-form") handleClubAddPlayerSubmit(e);
  else if (id === "club-invite-admin-form") handleClubInviteAdminSubmit(e);
  else if (id === "club-tournament-setup-form") handleClubTournamentSetupSubmit(e);
  else if (id === "tournament-team-form") handleTournamentTeamSubmit(e);
  else if (id === "claim-request-form") handleClaimRequestSubmit(e);
  else if (id === "merge-request-form") handleMergeRequestSubmit(e);
});

/* The only delegated `input` listener: live "already on the platform"
   suggestions for the club add-player sheet's name field. Debounced, needs
   2+ characters, and drops stale responses (suggestSeq) so a slow early
   query can't overwrite a newer one. */
let suggestTimer = null, suggestSeq = 0;
// Search-select open/close. pointerdown on an option is cancelled so the
// input keeps focus (no focusout) and the tap lands as a plain click; the
// focusout close is delayed as a backstop for browsers that move focus anyway.
document.addEventListener("focusin", (e) => {
  if (e.target.matches && e.target.matches(".combo input")) updateCombo(e.target, true);
});
document.addEventListener("focusout", (e) => {
  if (!(e.target.matches && e.target.matches(".combo input"))) return;
  const combo = e.target.closest(".combo");
  setTimeout(() => {
    if (!combo.isConnected || combo.contains(document.activeElement)) return;
    combo.querySelector(".combo-list").hidden = true;
  }, 200);
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && e.target.classList && e.target.classList.contains("team-builder-search")){
    e.preventDefault();
    // A visiting team's box takes visitors' names: Enter adds them.
    if (ui.tournamentTeamEdit && ui.tournamentTeamEdit.visiting) askAddBuilderPlayer();
  }
  // A pick box whose button isn't its form's submit (the opening sheet): Enter presses that button.
  if (e.key === "Enter" && e.target.dataset && e.target.dataset.pickEnter){
    e.preventDefault();
    if (e.target.dataset.pickEnter === "opening-use") useOpeningTyped();
  }
  // The fielder box is a search: Enter never records (or picks) the typed text.
  if (e.key === "Enter" && e.target.dataset && "fielderSearch" in e.target.dataset){
    e.preventDefault();
    fielderBoxEnter(e.target);
  }
  // A pick-or-add box (the fielder in Edit ball / Catch up): Enter never submits
  // the typed text; its list stays open to pick from (with nobody listed, it's + Add).
  if (e.key === "Enter" && e.target.dataset && e.target.dataset.strictTeam){
    e.preventDefault();
    const combo = e.target.closest(".combo");
    const add = combo && combo.querySelector(".combo-add");
    if (add && !combo.querySelector(".combo-opt:not(.combo-add)")) comboAddTyped(add);
    else updateCombo(e.target, true);
  }
  // A confirmation's typed box: Enter confirms, once it's ready.
  if (e.key === "Enter" && e.target.dataset && e.target.dataset.confirmField && ui.confirm){
    e.preventDefault();
    runConfirm();
  }
  if (e.key === "Escape"){
    if (ui.confirm) cancelConfirm();
    else if (ui.tournamentTeamEdit && document.querySelector(".team-modal")) closeTeamEdit();
    else if (ui.resultEntry && document.querySelector("#result-entry-form")) closeTopOverlay();
    else if (ui.sharePreview) closeSharePreview();
    else if (ui.presetInfo){ ui.presetInfo = null; render(); }
    else if (ui.pendingExtra){ ui.pendingExtra = null; render(); }
  }
});
document.addEventListener("pointerdown", (e) => {
  if (e.target.closest && e.target.closest(".combo-opt")) e.preventDefault();
});
document.addEventListener("input", (e) => {
  // A confirmation's typed box (askConfirm fields): kept in ui.confirm, and
  // the confirm button follows it, without a re-render.
  if (e.target.dataset && e.target.dataset.confirmField){
    const c = ui.confirm;
    if (!c) return;
    c.values[e.target.dataset.confirmField] = e.target.value;
    const ok = document.querySelector('#confirm-root [data-action="confirm-ok"]');
    if (ok) ok.disabled = c.busy || !confirmReady(c);
    return;
  }
  // Premier → Players: the search box refills the rows, without a re-render.
  if (e.target.matches && e.target.matches("[data-premier-search]")){
    ui.premierPlayerQuery = e.target.value;
    const list = document.querySelector(".premier-player-list");
    if (list) list.innerHTML = premierPlayerRowsHtml();
    return;
  }
  // Search-select (renderNameCombo): narrow the list as you type.
  if (e.target.closest && e.target.closest(".combo")){ updateCombo(e.target, true); return; }
  // Pick sheets: the box filters the one-tap rows under it.
  if (e.target.matches && e.target.matches("[data-pick-filter]")){
    // Searching again drops the picked fielder: the last thing done wins
    // (Confirm then asks for a pick rather than taking the old one).
    if (e.target.matches("[data-fielder-search]") && ui.wicketFielder){
      ui.wicketFielder = null; ui.wicketFielderPick = null;
      const box = e.target.closest(".fielder-box");
      box.querySelectorAll(".fielder-row.active").forEach(c => { c.classList.remove("active"); c.removeAttribute("aria-pressed"); });
      const tag = box.querySelector(".fielder-picked"); if (tag) tag.remove();
    }
    applyPickFilter(e.target); return;
  }
  // Team builder: keep the name in ui, and filter roster rows without a re-render.
  const builder = e.target.closest && e.target.closest("#tournament-team-form");
  if (builder && ui.tournamentTeamEdit){
    if (e.target.name === "teamName"){
      ui.tournamentTeamEdit.name = e.target.value;
      const badge = builder.querySelector(".team-badge"); if (badge) badge.textContent = nameInitials(e.target.value || "?");
    } else if (e.target.name === "teamSearch"){
      ui.tournamentTeamEdit.search = e.target.value;
      const q = e.target.value.trim().toLowerCase();
      let shown = 0, free = 0;
      builder.querySelectorAll(".pick-row").forEach(row => {
        row.hidden = !nameSearchHit(row.dataset.label, q);
        if (!row.hidden){ shown++; if (row.dataset.free === "1") free++; }
      });
      const none = builder.querySelector(".no-results"); if (none) none.hidden = shown > 0;
      const addFree = builder.querySelector('[data-action="team-builder-add-free"]');
      if (addFree){ addFree.disabled = !free; addFree.textContent = `+ All free${free ? ` (${free})` : ""}`; }
      const card = builder.querySelector(".builder-add");
      if (card){
        const typed = e.target.value.trim();
        card.querySelector(".builder-add-title").innerHTML = builderAddTitle(typed, ui.tournamentTeamEdit.visiting);
        card.querySelectorAll(".builder-add-actions button").forEach(b => { b.disabled = !typed || !!ui.tournamentTeamEdit.adding; });
      }
    }
    return;
  }
  // Match setup: "Who bats first?" tiles follow the typed team names.
  if (e.target.closest && e.target.closest("#match-setup-form") && (e.target.name === "teamA" || e.target.name === "teamB")){
    const key = e.target.name === "teamA" ? "A" : "B";
    document.querySelectorAll(`#match-setup-form [data-bat-label="${key}"]`).forEach(lbl => { lbl.textContent = e.target.value.trim() || `Team ${key}`; });
    return;
  }
  const form = e.target.closest && e.target.closest("#club-add-player-form");
  if (!form || e.target.name !== "name" || !supabaseClient) return;
  const box = form.querySelector(".platform-suggest");
  const query = e.target.value;
  clearTimeout(suggestTimer);
  if (query.trim().length < 2){ suggestSeq++; box.hidden = true; box.innerHTML = ""; return; }
  suggestTimer = setTimeout(() => {
    const seq = ++suggestSeq;
    searchPlatformPlayers(query).then(players => {
      if (seq !== suggestSeq || !box.isConnected) return;
      box.innerHTML = platformSuggestHtml(query, players);
      box.hidden = !players.length;
    });
  }, 250);
});

document.addEventListener("change", (e) => {
  // Settings → Restore a backup: the file picked (restoreGuestBackup asks before changing anything).
  if (e.target.id === "backup-file"){ const file = e.target.files && e.target.files[0]; e.target.value = ""; if (file) restoreGuestBackup(file); return; }
  // An open ⓘ panel next to the tournament-preset editor's match-preset
  // select follows the selection.
  if (e.target.name === "matchPresetId" && e.target.closest(".select-with-info") && presetInfoOpen("tournament-preset-editor")){
    ui.presetInfo.id = e.target.value; render();
    return;
  }
  // Mirror the tournament-team form into ui so a background re-render (e.g.
  // the roster finishing loading) doesn't drop half-made picks.
  if (e.target.closest && e.target.closest("#tournament-team-form") && ui.tournamentTeamEdit){
    if (e.target.name === "teamName") ui.tournamentTeamEdit.name = e.target.value;
    // Club side <-> visiting team: the rest of the builder follows.
    if (e.target.name === "teamKind"){ ui.tournamentTeamEdit.visiting = e.target.value === "visiting"; ui.tournamentTeamEdit.notice = null; render(); }
    return;
  }
  if ((e.target.name === "teamAId" || e.target.name === "teamBId") && e.target.closest("#match-setup-form")){
    // Picking the team the other side has swaps the two sides, so the pair
    // can never be one team twice (and two teams can still be flipped).
    const form = e.target.closest("form");
    const col = e.target.closest(".team-pick-col");
    const otherSide = col.dataset.side === "A" ? "B" : "A";
    const otherCol = form.querySelector(`.team-pick-col[data-side="${otherSide}"]`);
    const otherChecked = otherCol.querySelector("input:checked");
    if (otherChecked && otherChecked.value === e.target.value){
      const back = otherCol.querySelector(`input[value="${col.dataset.current}"]`);
      if (back){ back.checked = true; otherCol.dataset.current = back.value; }
    }
    col.dataset.current = e.target.value;
    ["A", "B"].forEach(k => {
      const r = form.querySelector(`input[name="team${k}Id"]:checked`);
      if (r) form.querySelectorAll(`[data-bat-label="${k}"]`).forEach(lbl => { lbl.textContent = r.closest("label").querySelector("b").textContent; });
    });
    return;
  }
  if (e.target.name === "teamIds"){
    const id = e.target.value;
    if (e.target.checked){ if (!ui.tournamentSetupTeamIds.includes(id)) ui.tournamentSetupTeamIds.push(id); }
    else { ui.tournamentSetupTeamIds = ui.tournamentSetupTeamIds.filter(x => x !== id); }
  }
  else if (e.target.classList.contains("photo-file-input")){
    // DOM-only update (no re-render) so anything already typed in the form survives.
    const file = e.target.files && e.target.files[0];
    const field = e.target.closest(".photo-field");
    if (!file || !field) return;
    const form = field.closest("form");
    resizeImageToDataUrl(file).then(dataUrl => {
      field.querySelector('input[name="photo"]').value = dataUrl;
      const preview = field.querySelector(".photo-preview");
      if (preview) preview.outerHTML = `<img class="profile-photo photo-preview" src="${dataUrl}" alt="">`;
      showFormError(form, "");
    }).catch(err => showFormError(form, err.message));
  }
  else if (e.target.id === "home-club-switcher"){
    const v = e.target.value;
    if (v === "__premier__"){
      state.view = "premier"; save(); render();
      fetchPremierData().then(render);
    } else { state.activeClubId = v || null; save(); render(); }
  }
});
