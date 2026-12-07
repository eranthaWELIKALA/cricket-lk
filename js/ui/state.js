/* Cricket.lk — UI state: state/ui objects, load/save/migration, guest data helpers.
   Classic script, loaded in order by index.html; all files share one global scope (see CLAUDE.md "Code layout"). */
/* ============================================================
   5. UI
   ============================================================ */
var state = defaultState();
function defaultUi(){
  return {
    pendingExtra: null, moreRunsKind: null, wicketFlow: null, wicketExtra: null, retire: null, ballEdit: null, scoreSet: null, nameLater: null, replacePick: null, opening: null, wicketFielder: null, wicketFielderPick: null, runoutRuns: 0, runoutEnd: "striker", runoutAt: null, showFullScorecard: false, liveScorecard: false, scorecard: null, matchDetail: null, playerStats: null, statsTab: "mvp", confirm: null, syncSheet: false, matchMenu: null, catchUp: null, squadError: null, pickDismissed: null, awayFromMatch: false, clubRosterLoading: null, clubTournamentLoading: null, editingClubMatchPreset: null, editingClubTournamentPreset: null, profile: null,
    matchSetupPresetId: null, presetInfo: null,
    tournamentSetupPresetId: null, tournamentSetupTeamIds: [],
    tournamentTab: null, resultEntry: null, sharePreview: null,
    // A club tournament's public page (#/t/<id>): which one, what loaded, the fetch in flight.
    publicTournamentId: null, publicTournament: null, publicTournamentLoading: null,
    selectedTeamId: null,
    presetsTab: "match", editingMatchPreset: null, editingTournamentPreset: null,
    editingPointsPreset: null, editingClubPointsPreset: null, clubPresetMessage: null,
    // Leaderboard sort per table: { mvp|bat|bowl|field: { key, dir } } (renderLeaderboards).
    statsSort: {},
    // The Records tab's section (renderRecords) and which honours lists show in full.
    recordsTab: null, honoursAll: null, recordSheet: null,
    // The leaderboards' period: { kind: "all"|"year"|"month", key, near } (statsPeriodFor).
    statsPeriod: { kind: "all", key: null, near: null },
    // cloud clubs (see CLOUD section) -- caches of fetched data, not persisted;
    // re-fetched whenever their screen is opened.
    myClubs: null, myClubsLoading: false, currentClubId: null, club: null, clubBusy: false, clubInviteMessage: null,
    clubMatchSetupType: null, // "practice" | "friendly" | "tournament", set when entering club match setup
    clubTournamentSetupPresetId: null, clubTournamentSetupName: null, currentTournamentId: null, clubTournament: null, tournamentTeamEdit: null, tournamentTeamBusy: false, tournamentTeamError: null,
    premierLoading: false, premier: null, // { players, premierMatches, pendingClaims, pendingMerges } -- see fetchPremierData()
    premierPlayerQuery: "", // Premier → Players' search box
    identity: null, identityLoading: false, // { myPlayer, pendingClaim, pendingMerges } for the signed-in viewer -- see fetchMyPlayerIdentity()
    afterSignIn: null, // { id, name }: a profile's "Sign in to claim" goes back there once signed in
    claimMessage: null, clubAddMessage: null, playerModal: null,
    sideMenuOpen: false
  };
}
var ui = defaultUi();

function save(){ DB.save(STORAGE_KEY, state); }

function migrateLegacy(){
  const legacy = DB.load(LEGACY_KEY);
  if (!legacy || !legacy.match) return null;
  const fresh = defaultState();
  fresh.match = legacy.match;
  fresh.snapshots = legacy.snapshots || [];
  return fresh;
}

/* One-time cleanup: before club matches stopped writing to the guest table,
   every name typed in a club match landed in state.players, so club players
   showed up in guest mode. Remove exactly those: a name that appears in a
   club match (archived or in progress) and nowhere guest -- not in any guest
   match, not on a saved local team. A guest player who merely shares a name
   with a club player and was never used anywhere else goes too; guest
   players are temporary and re-created by typing the name. Mutates `st`,
   returns the removed names. */
function purgeLeakedClubPlayers(st){
  const club = new Set(), keep = new Set();
  const matches = Object.values(st.matchHistory || {}).concat(st.match ? [st.match] : []);
  matches.forEach(m => matchPlayerNames(m).forEach(n => (m.clubId ? club : keep).add(n.toLowerCase())));
  Object.values(st.teams || {}).forEach(t => (t.playerIds || []).forEach(id => {
    if (st.players[id]) keep.add(st.players[id].name.toLowerCase());
  }));
  const removed = [];
  Object.values(st.players || {}).forEach(p => {
    const k = p.name.toLowerCase();
    if (club.has(k) && !keep.has(k)){ delete st.players[p.id]; removed.push(p.name); }
  });
  return removed;
}

/* One-time, per device: the cloud's clubs/players/matches were wiped
   (2026-09), so drop this device's archived copies of club matches (they'd
   otherwise keep feeding club stats via clubMatchesFor) and forget the
   selected club, which no longer exists. Guest matches (no clubId) and a
   match still in progress are left alone. Returns how many were removed. */
function purgeLocalClubMatches(st){
  let removed = 0;
  Object.keys(st.matchHistory || {}).forEach(id => {
    if (st.matchHistory[id] && st.matchHistory[id].clubId){ delete st.matchHistory[id]; removed++; }
  });
  st.activeClubId = null;
  return removed;
}

/* One-time per reset, per device: the cloud's matches and club tournaments
   were reset (2026-10-04 and again 2026-10-13,
   scripts/reset_tournaments_matches_stats.sql) -- clubs, rosters,
   players and presets were kept. Drop this device's archived club matches
   (they'd keep feeding club stats via clubMatchesFor), queued match /
   tournament / team ops (they'd re-upload what was wiped), and the cached
   copies of club matches and tournaments. Unlike purgeLocalClubMatches the
   selected club stays, since it still exists. Guest data and a match in
   progress are left alone. Returns how many matches and ops were removed. */
const RESET_202610_OP_KINDS = ["match", "tournament.create", "team.save", "team.delete"];
function purgeClubResults(st, ops, cache){
  let matches = 0;
  Object.keys(st.matchHistory || {}).forEach(id => {
    if (st.matchHistory[id] && st.matchHistory[id].clubId){ delete st.matchHistory[id]; matches++; }
  });
  st.viewTournamentId = null;
  const keptOps = (ops || []).filter(o => !RESET_202610_OP_KINDS.includes(o.kind));
  if (cache){
    cache.tournaments = {};
    Object.values(cache.clubs || {}).forEach(c => { c.matches = []; c.tournaments = []; });
  }
  return { matches, ops: (ops || []).length - keptOps.length, keptOps };
}

function load(){
  const data = DB.load(STORAGE_KEY);
  if (data){
    state = Object.assign(defaultState(), data);
    if (!state.guestPlayersCleaned){ purgeLeakedClubPlayers(state); state.guestPlayersCleaned = true; save(); }
    if (!state.clubDataReset202609){ purgeLocalClubMatches(state); state.clubDataReset202609 = true; save(); }
    // One flag per run of scripts/reset_tournaments_matches_stats.sql: a
    // device that already purged for an earlier run must purge again.
    if (!state.clubResultsReset202610 || !state.clubResultsReset20261013){
      outbox = purgeClubResults(state, outbox, cloudCache).keptOps; saveOutbox();
      if (cloudCache) saveCloudCache();
      state.clubResultsReset202610 = state.clubResultsReset20261013 = true; save();
    }
    if (!state.guestIdsLinked){ linkGuestMatchPlayerIds(state); state.guestIdsLinked = true; save(); }
    applyTheme(); return;
  }
  state = migrateLegacy() || defaultState();
  linkGuestMatchPlayerIds(state); state.guestIdsLinked = true;
  state.clubDataReset202609 = true;   // nothing from before the wipe to purge on a fresh/legacy install
  state.clubResultsReset202610 = state.clubResultsReset20261013 = true;
  applyTheme();
  save();
}

function pushSnapshot(){
  state.snapshots.push(JSON.parse(JSON.stringify(state.match)));
  if (state.snapshots.length > 80) state.snapshots.shift();
}

/* --- teams & players (persistent, swappable rosters; name autocomplete) --- */
/* Once per device: guest matches scored before player ids get them stored
   (match.playerIds) -- each name that's exactly one guest player on this
   phone. Read-time linking (player-ids.js) already counts them; storing them
   keeps them linked if that player is later renamed or removed, or a second
   player of that name is added. Names it can't tell stay unlinked (they still
   count by name). Club matches are linked by the database (supabase/025). */
function linkGuestMatchPlayerIds(st){
  const idx = playerNameIndex(Object.values(st.players || {}));
  const link = m => {
    if (!m || m.clubId || m.anonymous || !Array.isArray(m.innings)) return;
    matchPlayerNames(m).forEach(label => {
      if (isUnnamedPlayer(label) || matchPlayerId(m, label)) return;
      const ids = idx[String(label).trim().toLowerCase()];
      if (ids && ids.length === 1) setMatchPlayerId(label, ids[0], m);
    });
  };
  Object.values(st.matchHistory || {}).forEach(link);
  link(st.match);
  (st.snapshots || []).forEach(link);
}

function findOrCreatePlayer(name){
  const trimmed = (name || "").trim();
  const existing = Object.values(state.players).find(p => p.name.toLowerCase() === trimmed.toLowerCase());
  if (existing) return existing;
  const player = { id: genId("player"), name: trimmed };
  state.players[player.id] = player;
  return player;
}

function allPlayerNames(){ return Object.values(state.players).map(p => p.name); }

/* --- guest vs club scoping. Guest data (state.players / state.teams) lives
   only on this device and is only offered in guest matches. A club match's
   names belong to that club's roster instead -- and, via the same
   add_player_to_club RPC, to the global (Premier) players table, where one
   player can sit on any number of clubs' rosters. --- */
function activeMatchClubId(){ return state.match && state.match.clubId ? state.match.clubId : null; }
function activeSetupClubId(){ return activeMatchClubId() || (ui.clubMatchSetupType && ui.currentClubId) || null; }

/* Presets are per role too: guests use state.matchPresets/tournamentPresets
   (on this device); a club uses its own club_presets, cached on ui.club. The
   two are never merged -- club setup screens call these instead of reading
   the guest tables. */
function clubPresetList(kind, clubId){
  return ui.club && ui.club.id === clubId && ui.club.presets ? ui.club.presets[kind] || [] : [];
}
function clubSetupId(){ return ui.clubMatchSetupType && ui.currentClubId ? ui.currentClubId : null; }
function matchPresetChoices(){
  const c = clubSetupId();
  if (!c) return Object.values(state.matchPresets);
  // A club with no presets of its own gets the built-in ones (reference
  // data, not the guest's presets), so club and guest setup start alike.
  const loaded = ui.club && ui.club.id === c && ui.club.presets;
  const own = clubPresetList("match", c);
  return own.length || !loaded ? own : DEFAULT_MATCH_PRESETS;
}

// Labels: a second player of a name is "Name (2)" (labelledPlayers, player-ids.js).
function suggestionPlayerNames(){
  const clubId = activeMatchClubId();
  if (!clubId) return labelledPlayers(Object.values(state.players)).map(p => p.label);
  return ui.club && ui.club.id === clubId ? labelledPlayers(ui.club.roster).map(p => p.label) : [];
}
function suggestionTeamNames(){
  const clubId = activeSetupClubId();
  if (!clubId) return Object.values(state.teams).map(t => t.name);
  const club = (ui.myClubs || []).find(c => c.id === clubId) || (ui.club && ui.club.id === clubId ? ui.club : null);
  return club ? [club.name] : [];
}

/* Where a name typed during a match gets remembered. Guest match: the local
   players table, as always. Club match: never the guest table -- it goes to
   the club roster + global players (best effort, like syncMatchToCloud; the
   match itself is safe locally either way) and into the cached roster so the
   suggestions update straight away. */
/* Also records who the name is (match.playerIds, see player-ids.js): the
   guest player, the roster player (a "Name (2)" label is the second player
   of that name), a tournament visitor's "guest:" key, or -- when the add
   comes back from the server, or with a temp id while offline -- the new
   club or platform player. `pick`: the answer to "Is this him?"
   (confirmUnlisted): { id, row } an existing platform player (who joins the
   roster when it's the club's side), or { someoneNew: true }. */
function registerMatchPlayer(name, teamKey, pick){
  const trimmed = (name || "").trim();
  if (!trimmed || isUnnamedPlayer(trimmed)) return;   // a placeholder isn't a player
  const m = state.match;
  if (m && isGuestInMatch(m, trimmed)){ setMatchPlayerId(trimmed, guestPlayerKey(trimmed)); return; } // guests are never stored
  if (!pick && matchPlayerId(m, trimmed)) return;   // known already (a squad player, or named before)
  const clubId = activeMatchClubId();
  if (!clubId){
    const p = pick && pick.id ? state.players[pick.id] : playerByLabel(Object.values(state.players), trimmed) || findOrCreatePlayer(trimmed);
    if (p) setMatchPlayerId(trimmed, p.id);
    return;
  }
  const visitorSide = m.matchType === "friendly" && teamKey === "B";
  if (pick && pick.id){
    setMatchPlayerId(trimmed, pick.id);
    // A platform player picked for the club's own side joins its roster.
    const shown = (pick.row && pick.row.name) || trimmed;
    if (!visitorSide && ui.club && ui.club.id === clubId && !ui.club.roster.some(p => p.id === pick.id)){
      ui.club.roster.push({ id: pick.id, name: shown });
      if (supabaseClient && session) addExistingPlayerToClub(clubId, pick.id, shown).catch(() => {});
    }
    return;
  }
  const someoneNew = !!(pick && pick.someoneNew);
  const onRoster = !someoneNew && ui.club && ui.club.id === clubId ? playerByLabel(ui.club.roster, trimmed) : null;
  if (onRoster && onRoster.id){ setMatchPlayerId(trimmed, onRoster.id); return; }   // already a club player (lent to visitors or not) -- nothing to store
  // A visiting tournament team's own people are guests: a name typed for that
  // side that isn't in its squad is never stored (a squad name that isn't a
  // guest was added as a club player in Switch players, so it joins below).
  if (m.matchType !== "friendly" && isVisitingSide(m, teamKey)
      && !((m.squads && m.squads[teamKey]) || []).some(n => n.toLowerCase() === trimmed.toLowerCase())){
    setMatchPlayerId(trimmed, guestPlayerKey(trimmed));
    return;
  }
  // A friendly's visiting side (team B) isn't the home club's people: they
  // still become global players, but stay off this club's roster.
  const visitor = visitorSide;
  const rosterEntry = !visitor && ui.club && ui.club.id === clubId && !onRoster ? { id: null, name: trimmed } : null;
  if (rosterEntry) ui.club.roster.push(rosterEntry);
  // Queued if offline (submitCloudOp) -- syncs with everything else. The id
  // that comes back (a temp one while queued) is this name's in the match.
  const extra = someoneNew ? { someoneNew: true } : undefined;
  if (supabaseClient && session) (visitor ? addGlobalPlayer(trimmed, clubId, extra) : addPlayerToClub(clubId, trimmed, extra)).then(res => {
    const id = res && res.id;
    if (!id) return;
    if (rosterEntry && !rosterEntry.id) rosterEntry.id = id;
    if (state.match && state.match.clubId === clubId && matchPlayerNames(state.match).has(trimmed) && setMatchPlayerId(trimmed, id)) save();
  }).catch(() => {});
}

function createTeam(name){
  const team = { id: genId("team"), name: (name || "").trim(), playerIds: [] };
  state.teams[team.id] = team;
  return team;
}

function deleteTeam(teamId){ delete state.teams[teamId]; }

// A new guest player even when the name is taken: "someone new" (askIsThisHim).
function createGuestPlayer(name){
  const player = { id: genId("player"), name: (name || "").trim() };
  state.players[player.id] = player;
  return player;
}
// This phone's players called `name` (any case), as askIsThisHim rows.
function guestPlayersNamed(name){
  const k = (name || "").trim().toLowerCase();
  return Object.values(state.players).filter(p => p.name.trim().toLowerCase() === k).map(p => {
    const teams = Object.values(state.teams).filter(t => (t.playerIds || []).includes(p.id)).map(t => t.name);
    return { id: p.id, name: p.name, note: teams.length ? teams.join(", ") : "No team" };
  });
}

function addPlayerToTeam(teamId, name, playerId){
  const player = playerId && state.players[playerId] ? state.players[playerId] : findOrCreatePlayer(name);
  const team = state.teams[teamId];
  if (team && !team.playerIds.includes(player.id)) team.playerIds.push(player.id);
  return player;
}

function removePlayerFromTeam(teamId, playerId){
  const team = state.teams[teamId];
  if (team) team.playerIds = team.playerIds.filter(id => id !== playerId);
}

function movePlayerToTeam(playerId, fromTeamId, toTeamId){
  removePlayerFromTeam(fromTeamId, playerId);
  const team = state.teams[toTeamId];
  if (team && !team.playerIds.includes(playerId)) team.playerIds.push(playerId);
}

// Global delete (Players screen) -- also scrubs the player out of every
// team's roster so nothing keeps a dangling playerId.
function deletePlayer(playerId){
  delete state.players[playerId];
  Object.values(state.teams).forEach(t => { t.playerIds = t.playerIds.filter(id => id !== playerId); });
}

/* --- presets --- */
function saveMatchPreset(preset){
  const id = preset.id || genId("preset");
  state.matchPresets[id] = Object.assign({}, preset, { id });
  return state.matchPresets[id];
}
function deleteMatchPreset(id){ delete state.matchPresets[id]; }

function saveTournamentPreset(preset){
  const id = preset.id || genId("tpreset");
  state.tournamentPresets[id] = Object.assign({}, preset, { id });
  return state.tournamentPresets[id];
}
function deleteTournamentPreset(id){ delete state.tournamentPresets[id]; }

/* MVP points presets. Points are counted when stats are read, with the
   preset in use for that role -- the guest's (state.pointsPresetId) or the
   club's (the one marked `inUse`, else its first, else the built-in default)
   -- so changing it recounts every match. A player of the match already
   awarded keeps match.motm. Premier shows no points at all. */
function savePointsPreset(preset){
  const id = preset.id || genId("ppreset");
  state.pointsPresets[id] = Object.assign({}, preset, { id });
  return state.pointsPresets[id];
}
function deletePointsPreset(id){ delete state.pointsPresets[id]; }
function guestPointsPreset(){
  return state.pointsPresets[state.pointsPresetId] || Object.values(state.pointsPresets)[0] || DEFAULT_POINTS_PRESETS[0];
}
function clubPointsPreset(clubId){
  const own = clubPresetList("points", clubId) || [];
  return own.find(p => p.inUse) || own[0] || DEFAULT_POINTS_PRESETS[0];
}
function pointsPresetFor(match){
  return match && match.clubId ? clubPointsPreset(match.clubId) : guestPointsPreset();
}

/* --- tournaments & match history --- */
function createTournament({ name, tournamentPresetId, teamIds }){
  const tournament = { id: genId("tourney"), name: (name || "").trim(), tournamentPresetId, teamIds: (teamIds || []).slice(), matchIds: [] };
  state.tournaments[tournament.id] = tournament;
  return tournament;
}

/* The archive (and the cloud copy) leaves out the innings' action logs --
   they're kept apart, in the match log store below -- and the flags that only
   mean something on screen. */
function archivedCopy(match){
  const copy = JSON.parse(JSON.stringify(match));
  copy.innings.forEach(inn => { delete inn.log; delete inn.logBase; });
  delete copy.editingFromHistory; delete copy.reopenedFrom;
  return copy;
}
function archiveMatch(match){
  const archived = archivedCopy(match);
  archived.id = genId("match");
  archived.completedAt = Date.now();
  state.matchHistory[archived.id] = archived;
  if (match.tournamentId && state.tournaments[match.tournamentId]){
    state.tournaments[match.tournamentId].matchIds.push(archived.id);
  }
  keepMatchLogs(archived.id, match);
  return archived;
}

/* Each archived match's action logs ({ at, innings: [{ log, logBase } |
   null] } by archive id), so a finished match can still be edited ball by
   ball (Edit match on its scorecard sheet, matchWithLogs). They double a
   match's size, so they aren't in the archive -- `state` is saved on every
   ball -- and only the newest MATCH_LOGS_KEEP matches keep theirs; an older
   one can still have its final score set by hand. Its own storage key, like
   the cloud cache: running out of room there never costs the scorer's state. */
const MATCH_LOGS_KEY = "cricket.lk.matchlogs.v1";
const MATCH_LOGS_KEEP = 30;
let matchLogs = null;
function matchLogStore(){
  if (!matchLogs) matchLogs = DB.load(MATCH_LOGS_KEY) || {};
  return matchLogs;
}
function keepMatchLogs(id, match){
  const store = matchLogStore();
  const innings = match.innings.map(inn => inn.log ? { log: inn.log, logBase: inn.logBase } : null);
  if (innings.some(Boolean)) store[id] = { at: Date.now(), innings };
  else delete store[id];
  Object.keys(store).filter(k => !state.matchHistory[k]).forEach(k => delete store[k]);
  Object.keys(store).sort((a, b) => store[b].at - store[a].at).slice(MATCH_LOGS_KEEP).forEach(k => delete store[k]);
  DB.save(MATCH_LOGS_KEY, store);
}
/* A match deleted in the cloud (its id in supabase/015's deleted_matches,
   fetched with the club) leaves this device too: its archive entry, its
   kept log, any upload of it still queued here (the server would skip it
   anyway) and its place in a tournament's list. True if anything went.
   A club match's entry and log are kept in deletedMatchStash first, in case
   an admin restores it from Recently deleted (supabase/026). */
function forgetDeletedMatches(ids){
  const gone = (ids || []).filter(id => state.matchHistory[id]);
  const queued = outbox.filter(op => op.kind === "match" && op.args && (ids || []).includes(op.args.id));
  if (!gone.length && !queued.length) return false;
  const store = matchLogStore();
  gone.forEach(id => {
    const entry = state.matchHistory[id];
    if (entry.clubId) deletedMatchStash.put(id, { id, clubId: entry.clubId, at: Date.now(), entry, logs: store[id] || null });
  });
  gone.forEach(id => { delete state.matchHistory[id]; });
  Object.values(state.tournaments).forEach(t => { t.matchIds = (t.matchIds || []).filter(id => !gone.includes(id)); });
  gone.forEach(id => { delete store[id]; });
  DB.save(MATCH_LOGS_KEY, store);
  if (queued.length){ outbox = outbox.filter(op => !queued.includes(op)); saveOutbox(); }
  return true;
}
/* The other way: a club match this phone forgot that is in the cloud again
   (`serverIds`: the club's matches as just loaded) was restored, so its
   entry and kept log go back into the archive and it can be edited here as
   before. Display and editing already prefer a differing cloud copy
   (clubMatchesFor, takeNewerCloudCopy). Copies past DELETED_STASH_DAYS are
   dropped. True if the archive changed. */
async function recoverRestoredMatches(clubId, serverIds){
  const kept = await deletedMatchStash.all();
  if (!Array.isArray(kept) || !kept.length) return false;
  const inCloud = new Set(serverIds), now = Date.now();
  let changed = false;
  kept.forEach(s => {
    if (!s || !s.id) return;
    if (!(now - s.at < DELETED_STASH_DAYS * 864e5)){ deletedMatchStash.del(s.id); return; }
    if (s.clubId !== clubId || !inCloud.has(s.id)) return;
    if (!state.matchHistory[s.id] && s.entry){
      state.matchHistory[s.id] = s.entry;
      if (s.logs){ const store = matchLogStore(); store[s.id] = s.logs; DB.save(MATCH_LOGS_KEY, store); }
      changed = true;
    }
    deletedMatchStash.del(s.id);
  });
  return changed;
}

// An archived match with its logs put back (a copy), or null. An innings
// whose log wasn't kept is rebuilt from its scorecard where that's exact
// (rebuildInningsFromScorecard, ENGINE).
function matchWithLogs(id){
  const archived = state.matchHistory[id];
  if (!archived) return null;
  const m = JSON.parse(JSON.stringify(archived));
  const kept = matchLogStore()[id];
  if (kept) kept.innings.forEach((l, i) => {
    if (l && m.innings[i]){ m.innings[i].log = JSON.parse(JSON.stringify(l.log)); m.innings[i].logBase = JSON.parse(JSON.stringify(l.logBase)); }
  });
  m.innings.forEach((inn, i) => {
    if (inn.log || m.resultOnly) return;
    const rebuilt = rebuildInningsFromScorecard(m, i);
    if (rebuilt) m.innings[i] = rebuilt;
  });
  return m;
}
