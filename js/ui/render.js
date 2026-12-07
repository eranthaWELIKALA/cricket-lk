/* Cricket.lk — render(): picks the screen and layers sheets.
   Classic script, loaded in order by index.html; all files share one global scope (see CLAUDE.md "Code layout"). */
/* --- render loop & boot --- */
function render(){
  const root = document.getElementById("app");
  const m = state.match;
  // The guest edition has no cloud screens and no clubs to act as.
  if (GUEST_EDITION && (!GUEST_EDITION_VIEWS.has(state.view) || state.activeClubId)){
    if (!GUEST_EDITION_VIEWS.has(state.view)) state.view = "home";
    state.activeClubId = null; save();
  }
  // A "no names" match never pauses for a name: fill the empty slots first.
  if (m && fillAnonymousSlots(m)) save();
  // The screen state.view names is the one on show: no match, or a match in
  // progress the scorer has stepped away from (☰ → Home, a tournament...).
  // The loaders below go by this, not by "no match": while away, a club
  // tournament's dashboard (or Home after a reload) used to spin until the
  // match ended. Result shows over any view, so it doesn't count.
  const viewShown = !m || (m.status !== "complete" && !!ui.awayFromMatch);
  // Home's club switcher needs ui.myClubs; fetch it once, lazily, rather
  // than on every screen -- guarded so a pending fetch never re-fires.
  // (A tournament's public page needs it too: a member gets a way into the club's own dashboard.)
  if (viewShown && (state.view === "home" || state.view === "myClubs" || state.view === "publicTournament") && session && ui.myClubs === null && !ui.myClubsLoading){
    ui.myClubsLoading = true;
    fetchMyClubs().then(() => { ui.myClubsLoading = false; render(); });
  }
  // ui isn't persisted, so a saved profile view has nothing to show after a
  // reload (a profile *URL* reopens it -- see applyRoute).
  if (state.view === "playerProfile" && !ui.profile) state.view = "home";
  // Both wait for the cloud client (it isn't there yet on the first render
  // after a reload) -- unless cloud isn't configured at all.
  const cloudReady = !!supabaseClient || !SUPABASE_URL;
  if (state.view === "playerProfile" && ui.profile.pending && cloudReady) loadPlayerProfile();
  // A tournament's public page: its id comes from the URL (applyRoute), so a
  // saved view with no URL behind it (the app relaunched at #/) goes Home.
  if (state.view === "publicTournament" && !ui.publicTournamentId) state.view = "home";
  if (state.view === "publicTournament" && cloudReady && (!ui.publicTournament || ui.publicTournament.id !== ui.publicTournamentId)
    && ui.publicTournamentLoading !== ui.publicTournamentId) loadPublicTournament(ui.publicTournamentId);
  // Account's Player profile card: who the viewer is on the platform (their
  // claimed profile, or a claim waiting). Reset on each visit (go-account).
  // A tournament's My stats tab, and the You on a player's own leaderboard
  // rows (club and Premier Stats too), need it as well.
  const IDENTITY_VIEWS = ["account", "clubTournamentDashboard", "publicTournament", "clubStats", "premierStats"];
  if (IDENTITY_VIEWS.includes(state.view) && session && supabaseClient && !needsInternet() && !ui.identity && !ui.identityLoading){
    ui.identityLoading = true;
    fetchMyPlayerIdentity().catch(() => {}).then(() => {
      ui.identityLoading = false;
      if (!ui.identity && session) ui.identity = { myPlayer: null, pendingClaim: null, pendingMerges: [] };
      render();
    });
  }
  // Premier screens and profiles (both tiers) need ui.premier; load it once.
  if ((state.view.startsWith("premier") || state.view === "playerProfile") && cloudReady && !ui.premier && !ui.premierLoading){
    ui.premierLoading = true;
    fetchPremierData().then(() => { ui.premierLoading = false; render(); });
  }
  // Clubs used to have a dashboard of their own ("clubHome"); a club is now
  // Home acting as it. An old saved view or #/clubs/<id> link lands there.
  if (state.view === "clubHome"){
    const id = ui.currentClubId || state.viewClubId;
    if (id) state.activeClubId = id;
    state.view = "home"; save();
  }
  // A persisted club view after a reload has no ui.currentClubId /
  // currentTournamentId (ui isn't saved): take them from state.viewClubId /
  // viewTournamentId, and if there's still nothing to show, fall back to a
  // screen that can render instead of an endless spinner.
  const CLUB_VIEWS = ["clubPlayers", "clubPresets", "clubStats", "clubAdmins", "clubTournamentSetup", "clubTournamentDashboard"];
  if (viewShown && CLUB_VIEWS.includes(state.view)){
    if (!ui.currentClubId) ui.currentClubId = state.viewClubId || state.activeClubId;
    if (state.view === "clubTournamentDashboard" && !ui.currentTournamentId) ui.currentTournamentId = state.viewTournamentId;
    if (!ui.currentClubId || (state.view === "clubTournamentDashboard" && !ui.currentTournamentId)) state.view = "home";
  }
  // A club the user only plays for (supabase/020) is read only: no setup or
  // Presets screens, even by a link or a reload.
  if (viewShown && ["clubPresets", "clubTournamentSetup", "matchSetup"].includes(state.view) && ui.currentClubId
      && (state.view !== "matchSetup" || ui.clubMatchSetupType) && !clubCanEdit(ui.currentClubId)){
    state.view = "home"; save();
  }
  // A club tournament belongs to the club that organizes it, whichever club
  // screen was open before (or a link said): its back bar, Start match, Enter
  // result, roster and presets all follow the tournament once it's loaded.
  const ct = ui.clubTournament;
  if (viewShown && ct && ct.id === ui.currentTournamentId && ct.organizer_club_id && ui.currentClubId !== ct.organizer_club_id
      && (state.view === "clubTournamentDashboard" || (state.view === "matchSetup" && ui.clubMatchSetupType === "tournament"))){
    ui.currentClubId = ct.organizer_club_id;
  }
  // Club screens read the user's role in the club (clubCanEdit) from
  // ui.myClubs, so a reload straight onto one loads it too.
  if (viewShown && CLUB_VIEWS.includes(state.view) && session && ui.myClubs === null && !ui.myClubsLoading){
    ui.myClubsLoading = true;
    fetchMyClubs().then(() => { ui.myClubsLoading = false; render(); });
  }
  // A club screen belongs to the club you're acting as, so its back bar
  // ("Home") lands on that club's Home -- even when it was reached by a link.
  if (CLUB_VIEWS.includes(state.view) && (state.viewClubId !== ui.currentClubId || state.viewTournamentId !== ui.currentTournamentId || (ui.currentClubId && state.activeClubId !== ui.currentClubId))){
    state.viewClubId = ui.currentClubId || null; state.viewTournamentId = ui.currentTournamentId || null;
    if (ui.currentClubId) state.activeClubId = ui.currentClubId;
    save();
  }
  // Club data (roster, matches, presets) is loaded once per club the screen
  // in front of you needs: a club match, Home while acting as a club, or a
  // club setup screen. ui.clubRosterLoading marks the one fetch in flight (so
  // a re-render never fires a second) and is cleared when it lands, so a club
  // whose data was dropped (ui.club = null) is loaded again.
  // A club match's own club comes first, away or not: its pick sheets read
  // ui.club's roster the moment the scorer resumes.
  const wantClubId = m && m.clubId ? m.clubId
    : (viewShown && state.view === "home" && state.activeClubId && (ui.myClubs || []).some(c => c.id === state.activeClubId)) ? state.activeClubId
    : (viewShown && (state.view === "matchSetup" || state.view === "clubTournamentSetup") && ui.currentClubId && (state.view !== "matchSetup" || ui.clubMatchSetupType)) ? ui.currentClubId
    : (viewShown && ["clubPlayers", "clubPresets", "clubStats", "clubAdmins", "clubTournamentDashboard"].includes(state.view) && ui.currentClubId) ? ui.currentClubId
    : null;
  if (wantClubId && supabaseClient && session && (!ui.club || ui.club.id !== wantClubId) && ui.clubRosterLoading !== wantClubId){
    ui.clubRosterLoading = wantClubId;
    fetchClubDetail(wantClubId).then(() => {
      if (ui.clubRosterLoading === wantClubId) ui.clubRosterLoading = null;
      render();
    });
  }
  // Same for a club tournament's dashboard (open-club-tournament, a reload,
  // back, a link), with a match in progress too while the scorer is away from
  // it. A tournament that can't be found (or isn't cached while offline) goes
  // back to the club rather than spinning.
  const wantTournamentId = viewShown && (state.view === "clubTournamentDashboard" || (state.view === "matchSetup" && ui.clubMatchSetupType === "tournament")) ? ui.currentTournamentId : null;
  if (wantTournamentId && supabaseClient && session && (!ui.clubTournament || ui.clubTournament.id !== wantTournamentId) && ui.clubTournamentLoading !== wantTournamentId){
    ui.clubTournamentLoading = wantTournamentId;
    fetchClubTournamentDetail(wantTournamentId).then(() => {
      if (ui.clubTournamentLoading === wantTournamentId) ui.clubTournamentLoading = null;
      if (!ui.clubTournament && state.view === "clubTournamentDashboard" && ui.currentTournamentId === wantTournamentId){
        state.view = "home"; ui.currentTournamentId = null; save();
      }
      render();
    });
  }
  let html;
  const inProgress = !!(m && m.status !== "complete");
  const away = inProgress && ui.awayFromMatch;
  if (inProgress && !away){
    html = m.status === "innings_break" ? renderInningsBreak(m) : renderLive(m);
  } else if (m && m.status === "complete"){
    html = renderResult(m);
  } else if (state.view === "teams"){
    html = renderTeamsScreen();
  } else if (state.view === "players"){
    html = renderPlayersScreen();
  } else if (state.view === "presets"){
    html = renderPresetsScreen();
  } else if (state.view === "matchSetup"){
    html = renderMatchSetup();
  } else if (state.view === "tournamentSetup"){
    html = renderTournamentSetup();
  } else if (state.view === "tournamentDashboard"){
    html = renderTournamentDashboard();
  } else if (state.view === "stats"){
    html = renderStatsScreen();
  } else if (state.view === "signIn"){
    html = renderSignIn();
  } else if (state.view === "signUp"){
    html = renderSignUp();
  } else if (state.view === "account"){
    html = renderAccount();
  } else if (state.view === "myClubs"){
    html = renderMyClubs();
  } else if (state.view === "clubTournamentSetup"){
    html = renderClubTournamentSetup();
  } else if (state.view === "clubTournamentDashboard"){
    html = renderClubTournamentDashboard();
  } else if (state.view === "publicTournament"){
    html = renderPublicTournament();
  } else if (state.view === "premier"){
    html = renderPremierScreen();
  } else if (["premierPlayers", "premierTeams", "premierStats"].includes(state.view) && !ui.premier){
    html = `<div class="screen">${renderBackBar("Premier", "premier")}${loadingHtml()}</div>`;
  } else if (state.view === "premierPlayers"){
    html = renderPremierPlayers();
  } else if (state.view === "premierTeams"){
    html = renderPremierTeams();
  } else if (state.view === "premierStats"){
    html = renderPremierStats();
  } else if (state.view === "settings"){
    html = renderSettingsScreen();
  } else if (state.view === "playerProfile"){
    html = renderPlayerProfile();
  } else if (state.view === "clubPlayers"){
    html = renderClubPlayers();
  } else if (state.view === "clubPresets"){
    html = renderClubPresets();
  } else if (state.view === "clubStats"){
    html = renderClubStats();
  } else if (state.view === "clubAdmins"){
    html = renderClubAdmins();
  } else {
    html = renderHome();
  }
  const canNavigate = !m || inProgress;
  // Hidden on the auth screens themselves -- showing a "Sign in" CTA
  // while already on the sign-in form (or signed-out on Account, which
  // renders the same form) is redundant clutter, not a shortcut to anywhere.
  const onAuthScreen = state.view === "signIn" || state.view === "signUp" || state.view === "account";
  root.classList.toggle("live-mode", !!(inProgress && !away && m.status !== "innings_break"));
  // Loading indicators are off while a match is on screen (see "activity").
  document.body.classList.toggle("live-scoring", !!(inProgress && !away));
  const appDrafts = captureFormDrafts(root);
  // Same screen re-rendered (a tap, a sheet opening, a ball scored): skip the
  // screen's settle animation, and only pulse the score when it changed --
  // replaying them on every render is what made taps flicker.
  // Home acting as another role is new content too (its tiles rise in again).
  const screenKey = navKey() + (m ? ":" + m.status : "") + (navKey() === "home" ? ":" + (state.activeClubId || "") : "");
  const sameScreen = root.dataset.screenKey === screenKey;
  const prevScore = sameScreen ? (root.querySelector(".score-n") || {}).textContent : null;
  const prevChips = sameScreen ? new Set([...root.querySelectorAll("[data-chip]")].map(c => c.dataset.chip)) : null;
  const prevTabs = sameScreen ? activeTabs(root) : null;
  // Content that animates when it changes on the same screen (a stats podium
  // for another month, say) carries data-anim-key; a key that wasn't there
  // before gets .anim-new.
  const prevAnimKeys = sameScreen ? new Set([...root.querySelectorAll("[data-anim-key]")].map(e => e.dataset.animKey)) : null;
  const menuWasOpen = !!root.querySelector(".side-menu");
  // A search box marked data-keep-focus keeps focus (and the caret) across a
  // re-render, so a background render while typing doesn't drop the keyboard.
  const act = document.activeElement;
  const keepFocus = act && root.contains(act) && act.dataset && act.dataset.keepFocus
    ? { key: act.dataset.keepFocus, start: act.selectionStart, end: act.selectionEnd } : null;
  syncRoute();
  root.innerHTML = renderTopBar(canNavigate, onAuthScreen) + html + renderPlayersDatalist() + renderTeamsDatalist()
    + (canNavigate ? renderSideMenu() : "");
  root.dataset.screenKey = screenKey;
  if (sameScreen){
    const scr = root.querySelector(".screen");
    if (scr) scr.classList.add("no-anim");
    const score = root.querySelector(".score-n");
    if (score && score.textContent === prevScore) root.querySelector(".score-tile").classList.add("no-anim");
    root.querySelectorAll("[data-chip]").forEach(c => { if (prevChips.has(c.dataset.chip)) c.classList.add("no-anim"); });
    markTabSwitches(root, prevTabs);
    root.querySelectorAll("[data-anim-key]").forEach(e => { if (!prevAnimKeys.has(e.dataset.animKey)) e.classList.add("anim-new"); });
  }
  if (menuWasOpen) root.querySelectorAll(".side-menu, .side-menu-backdrop").forEach(el => el.classList.add("no-anim"));
  restoreFormDrafts(root, appDrafts);
  if (keepFocus){
    const el = root.querySelector(`[data-keep-focus="${keepFocus.key}"]`);
    if (el){ el.focus(); try { el.setSelectionRange(keepFocus.start, keepFocus.end); } catch (_){} }
  }

  const modalRoot = document.getElementById("modal-root");
  let modalHtml = "";
  // Player modals (club Players / profile) only exist off the live screen.
  // modalKey lets an already-open one survive re-renders untouched.
  let modalKey = "";
  const pm = ui.playerModal;
  const pmValid = pm && (!inProgress || away) && (
    (pm.kind === "add" && state.view === "clubPlayers") ||
    (pm.kind === "edit" && state.view === "playerProfile" && ui.profile && ui.profile.data && ui.profile.data.can_see_contact));
  if (pm && !pmValid) ui.playerModal = null;
  // A completed match's scorecard sheet belongs to the screen it was opened on.
  const mdValid = !!(ui.matchDetail && ui.matchDetail.view === state.view && (!inProgress || away));
  if (ui.matchDetail && !mdValid) ui.matchDetail = null;
  // A player's figures (a leaderboard name, "Your stats"): the scorecard sheet can open over it.
  const psValid = !!(ui.playerStats && ui.playerStats.view === state.view && (!inProgress || away));
  if (ui.playerStats && !psValid) ui.playerStats = null;
  // A record's full list (Records tab), under the player / scorecard sheets its rows open.
  const rsValid = !!(ui.recordSheet && ui.recordSheet.view === state.view && (!inProgress || away));
  if (ui.recordSheet && !rsValid) ui.recordSheet = null;
  // "Enter result only" (tournament dashboards) belongs to the view it was opened on.
  const resultEntryOpen = !!(ui.resultEntry && ui.resultEntry.view === state.view && (!inProgress || away)
    && (state.view === "tournamentDashboard" || (state.view === "clubTournamentDashboard" && ui.clubTournament)));
  if (ui.resultEntry && ui.resultEntry.view !== state.view) ui.resultEntry = null;
  const teamEditOpen = ui.tournamentTeamEdit && state.view === "clubTournamentDashboard" && ui.clubTournament && !ui.clubTournament.teams_unavailable && (!inProgress || away);
  // The shared confirmation sheet has its own layer above everything (see
  // askConfirm), so the sheet under it stays in the DOM -- typed input and
  // all -- while it asks.
  // The live scorecard sheet belongs to one stretch of live scoring: an
  // innings ending (or the match leaving the screen) closes it for good.
  // ui.liveScorecard holds the status it was opened in ("live" / "innings_break"),
  // so the innings ending closes it rather than carrying it onto the break.
  if (ui.liveScorecard && !(m && m.status === ui.liveScorecard && !away)) ui.liveScorecard = false;
  // Editing a ball belongs to the match on screen (live, the break, or its Result).
  const ballEditOpen = !!(ui.ballEdit && m && !away && ballEditAllowed(m) && editableBall(m, ui.ballEdit.inn, ui.ballEdit.seq));
  if (ui.ballEdit && !ballEditOpen) ui.ballEdit = null;
  const scoreSetOpen = !!(ui.scoreSet && m && !away && ballEditAllowed(m));
  if (ui.scoreSet && !scoreSetOpen) ui.scoreSet = null;
  if (ui.catchUp && !(m && (m.status === "opening" || m.status === "live"))) ui.catchUp = null;
  // Retiring a batter: only while one of them is still at the end it names.
  if (ui.retire && !(retireAllowed(m) && currentInnings(m)[ui.retire.end])) ui.retire = null;
  // Naming an unnamed player: same rule as editing a ball, and only while that placeholder is still there.
  const nameLaterOpen = !!(ui.nameLater && m && !away && ballEditAllowed(m) && unnamedPlayers(m).some(u => u.name === ui.nameLater.name));
  if (ui.nameLater && !nameLaterOpen) ui.nameLater = null;
  // Changing a wrongly picked player: same rule, while they're still in that innings.
  const replacePickOpen = !!(ui.replacePick && m && !away && canReplacePick(m) && replacePickStillThere(m, ui.replacePick));
  if (ui.replacePick && !replacePickOpen) ui.replacePick = null;
  if (ui.sharePreview && ui.sharePreview.view !== navKey()) ui.sharePreview = null;
  if (ui.sharePreview){
    modalHtml = renderSharePreviewModal();
  } else if (ui.syncSheet && session){
    modalHtml = renderSyncSheet();
  } else if (pmValid){
    modalKey = pm.kind;
    modalHtml = pm.kind === "add" ? renderClubAddPlayerModal() : renderPlayerEditModal();
  } else if (teamEditOpen){
    modalHtml = renderTournamentTeamModal();
  } else if (mdValid){
    modalHtml = renderMatchDetailModal();
  } else if (psValid){
    modalHtml = renderPlayerStatsModal();
  } else if (rsValid){
    modalHtml = renderRecordSheetModal();
  } else if (resultEntryOpen){
    modalKey = "result-entry";   // keep typed scores across background re-renders
    modalHtml = renderResultEntryModal();
  } else if (nameLaterOpen){
    modalHtml = renderNameLaterModal(m);
  } else if (replacePickOpen){
    modalHtml = renderReplacePickModal(m);
  } else if (ballEditOpen){
    modalHtml = renderBallEditModal(m);
  } else if (scoreSetOpen){
    modalKey = "score-set";   // keep typed scores across background re-renders
    modalHtml = renderScoreSetModal(m);
  } else if (away){
    modalHtml = "";
  } else if (m && (m.status === "opening" || m.status === "live") && ui.catchUp){
    modalKey = "catch-up:" + ui.catchUp.rev;   // only our own edits rebuild it (catchUpEdit)
    modalHtml = renderCatchUpModal(m);
  } else if (m && m.status !== "complete" && ui.matchMenu){
    modalHtml = renderMatchMenuModal(m);
  } else if (m && m.status === "live" && ui.retire){
    modalHtml = renderRetireModal(currentInnings(m));
  } else if (m && (m.status === "live" || m.status === "innings_break") && ui.liveScorecard){
    modalHtml = renderLiveScorecardModal(m);
  } else if (m && m.status === "opening"){
    modalHtml = renderOpeningModal(m);
  } else if (m && m.status === "live"){
    const inn = currentInnings(m);
    const slot = pendingBatsmanSlot(inn);
    const later = pickSheetDismissed(m);
    if (slot){ if (!later) modalHtml = renderNewBatsmanModal(inn, slot); }
    else if (!inn.bowler){ if (!later) modalHtml = renderNewBowlerModal(inn); }
    else if (ui.wicketFlow) modalHtml = renderWicketModal(inn);
    else if (ui.pendingExtra) modalHtml = renderExtraRunsModal(inn);
  }
  if (!(modalKey && modalRoot.dataset.modalKey === modalKey)){
    // Re-rendering the same sheet (a tap inside it) keeps its scroll position
    // and skips the slide-up animation -- see data-keep-scroll.
    const prev = modalRoot.querySelector("[data-keep-scroll]");
    const keep = prev ? { key: prev.dataset.keepScroll, top: prev.scrollTop } : null;
    const hadBackdrop = !!modalRoot.querySelector(".modal-backdrop");
    const modalDrafts = captureFormDrafts(modalRoot);
    const sheetTabs = activeTabs(modalRoot);
    modalRoot.innerHTML = modalHtml;
    markTabSwitches(modalRoot, sheetTabs);
    // Sheet -> sheet (e.g. wicket -> new batsman): the scrim is already up.
    const backdrop = hadBackdrop && modalRoot.querySelector(".modal-backdrop");
    if (backdrop) backdrop.classList.add("no-anim");
    modalRoot.dataset.modalKey = modalKey;
    restoreFormDrafts(modalRoot, modalDrafts);
    modalRoot.querySelectorAll("[data-pick-filter]").forEach(i => { if (i.value) applyPickFilter(i); });
    const again = keep && modalRoot.querySelector(`[data-keep-scroll="${keep.key}"]`);
    if (again){ again.classList.add("no-anim"); again.scrollTop = keep.top; }
    if (modalKey === "add"){ const first = modalRoot.querySelector('input[name="name"]'); if (first) first.focus(); }
  }
  const confirmRoot = document.getElementById("confirm-root");
  const prevConfirm = confirmRoot.querySelector("[data-keep-scroll]");
  const confirmTop = prevConfirm ? prevConfirm.scrollTop : null;
  // A box being typed in (askConfirm's fields) keeps focus and caret.
  const typing = document.activeElement && confirmRoot.contains(document.activeElement) && document.activeElement.dataset.confirmField
    ? { name: document.activeElement.dataset.confirmField, at: document.activeElement.selectionStart, to: document.activeElement.selectionEnd } : null;
  confirmRoot.innerHTML = ui.confirm ? renderConfirmModal() : "";
  const againConfirm = confirmTop != null && confirmRoot.querySelector("[data-keep-scroll]");
  if (againConfirm){
    againConfirm.classList.add("no-anim"); againConfirm.scrollTop = confirmTop;
    againConfirm.closest(".modal-backdrop").classList.add("no-anim");
  }
  const typed = typing && confirmRoot.querySelector(`[data-confirm-field="${typing.name}"]`);
  if (typed && !typed.disabled){ typed.focus(); try { typed.setSelectionRange(typing.at, typing.to); } catch (_){} }
  showBoardAboveSheet();
  focusLatestBalls();
  showActiveTabs();
  // The DOM was just replaced: put the tapped button's spinner back.
  if (activity.shown || document.querySelector(".is-loading")) applyActivity();
  if (liveMoment) playLiveMoment();
}

/* Which tab each tab row shows (by its data-action), so a re-render can let
   the content of a row whose tab just changed fade in (.tab-switched) --
   and nothing else, since every render replaces the whole DOM. */
function activeTabs(rootEl){
  const tabs = {};
  rootEl.querySelectorAll(".tab-row .tab-btn.active").forEach(b => { tabs[b.dataset.action] = b.dataset.tab; });
  return tabs;
}
function markTabSwitches(rootEl, before){
  rootEl.querySelectorAll(".tab-row .tab-btn.active").forEach(b => {
    const was = before[b.dataset.action];
    if (was != null && was !== b.dataset.tab) b.closest(".tab-row").classList.add("tab-switched");
  });
}

/* The pick/wicket sheets (.modal-backdrop.with-score) leave the live board's
   own score tiles uncovered instead of repeating them in a banner: the scrim
   starts just below #app's .score-bento (--board-h, measured -- the live
   screen is one fixed viewport, so it doesn't move), there's no blur, the
   sheet is capped to the space below it. The scrim still takes every tap
   (a tap must never reach the run pad under a sheet). With no board behind
   the sheet the banner (renderSheetScore) stays as the fallback. */
function showBoardAboveSheet(){
  const backdrop = document.querySelector("#modal-root .modal-backdrop.with-score");
  if (!backdrop) return;
  const board = document.querySelector("#app .score-bento");
  const bottom = board ? board.getBoundingClientRect().bottom : 0;
  if (!board || bottom <= 0 || bottom > window.innerHeight * 0.45){
    backdrop.classList.remove("board-through"); backdrop.style.removeProperty("--board-h"); return;
  }
  backdrop.style.setProperty("--board-h", Math.ceil(bottom + 8) + "px");
  backdrop.classList.add("board-through");
}
window.addEventListener("resize", () => { showBoardAboveSheet(); focusLatestBalls(); });
