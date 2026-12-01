/* Cricket.lk — cloud: Supabase client, auth, outbox sync, read cache, cloud RPCs.
   Classic script, loaded in order by index.html; all files share one global scope (see CLAUDE.md "Code layout"). */
/* ============================================================
   4. CLOUD — Supabase client, auth session, and the platform-wide
   admin flag. Everything here is additive: with SUPABASE_URL/
   SUPABASE_ANON_KEY unset, `supabaseClient` stays null and every
   cloud-gated screen/action just falls back to "sign in required" —
   local guest scoring never depends on any of this, and no network
   request happens at all on an unconfigured deployment.
   Session/profile/isAdmin are deliberately plain top-level `let`
   vars, NOT fields on `state` or `ui`: `state` is JSON-persisted via
   DB.save() (a Supabase session object doesn't belong in that blob,
   supabase-js manages its own persistence) and `ui` gets wholesale
   reset (`ui = defaultUi()`) at points like finishing a match, which
   would otherwise wipe sign-in status out from under the user.
   The supabase-js library is loaded dynamically (not a static
   <script> tag) so a slow/blocked CDN fetch can never delay booting
   the core scorer — see loadSupabaseLib() below.
   ============================================================ */
/* The guest edition (the Android app, mobile/) is this same app with no cloud
   at all: no sign-in, clubs, Premier or sync. Its build sets
   window.CRICKET_LK_EDITION = "guest" before these scripts (and blanks the
   two keys below); the website leaves it unset. `var` so test.js can read it.
   See CLAUDE.md "Guest edition: the Android app". */
var GUEST_EDITION = typeof window !== "undefined" && window.CRICKET_LK_EDITION === "guest";
const SUPABASE_URL = "https://xfsaldtvvcuyondayjjw.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_jDfjBu62WssP3fKEbbfVKw_ZyoxCXUm";  // publishable key -- safe to expose, access is enforced by RLS
const SUPABASE_JS_CDN_URL = "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/dist/umd/supabase.js";

function loadSupabaseLib(){
  if (typeof window.supabase !== "undefined") return Promise.resolve(window.supabase);
  return new Promise((resolve, reject) => {
    const el = document.createElement("script");
    el.src = SUPABASE_JS_CDN_URL;
    el.onload = () => resolve(window.supabase);
    el.onerror = () => reject(new Error("Failed to load supabase-js"));
    document.head.appendChild(el);
  });
}

function makeCloudAuthStorage(){
  const backend = DB.rawBackend; // same window.storage -> localStorage -> null tier as DB
  const mem = {};
  return {
    getItem: (key) => Promise.resolve(backend ? backend.getItem(key) : (key in mem ? mem[key] : null)),
    setItem: (key, value) => {
      try { if (backend) backend.setItem(key, value); else mem[key] = value; }
      catch (_){ mem[key] = value; }
      return Promise.resolve();
    },
    removeItem: (key) => {
      try { if (backend) backend.removeItem(key); } catch (_){}
      delete mem[key];
      return Promise.resolve();
    }
  };
}

/* --- offline-first: outbox + read cache ------------------------------------
   Every club write goes through submitCloudOp(kind, args): online with an
   empty queue it runs straight away (so errors like a duplicate team name
   still show on the form); offline, or behind earlier unsynced changes, it's
   appended to the OUTBOX (persisted under its own storage key) and replayed
   in order by syncNow() whenever the app is online and signed in. Creates
   carry client-generated uuids, so a replay after a lost response is safe
   (a duplicate-id error just means "already saved").
   Reads (fetchMyClubs / fetchClubDetail / fetchClubTournamentDetail) keep the
   last server copy in CLOUD CACHE (own key, per user, cleared on sign-out)
   and fall back to it offline; either way, pending ops are laid over the top
   (overlayClubData / overlayTournamentData) so the UI shows offline edits.
   The pure helpers below take their inputs explicitly and are tested. */
const OUTBOX_KEY = "cricket.lk.outbox.v1";
const CLOUD_CACHE_KEY = "cricket.lk.cloudcache.v1";
const TEMP_ID_PREFIX = "tmp:";   // a player added offline, until add_player_to_club returns the real id

function newUuid(){
  if (typeof crypto !== "undefined" && crypto.randomUUID) return crypto.randomUUID();
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, c => {
    const r = Math.random() * 16 | 0; return (c === "x" ? r : (r & 3 | 8)).toString(16);
  });
}
/* A failed fetch (offline, DNS, timeout) -- worth retrying later -- as
   opposed to a real database answer (RLS, constraint, missing SQL), which
   has a code and won't change by retrying. */
function isNetworkError(err, online){
  if (!err) return false;
  if (online === false) return true;
  const msg = String((err && err.message) || err);
  return !err.code && /fetch|network|load failed|timed? ?out|abort|offline/i.test(msg);
}
/* Deep-replace a temp id with the real one (outbox payloads, caches, open edits). */
function replaceIdDeep(obj, from, to){
  if (Array.isArray(obj)) return obj.map(v => replaceIdDeep(v, from, to));
  if (obj && typeof obj === "object"){
    const out = {};
    Object.keys(obj).forEach(k => { out[k] = replaceIdDeep(obj[k], from, to); });
    return out;
  }
  return obj === from ? to : obj;
}
/* Add `op` to `queue` (returns the new queue), folding it into a pending op
   for the same thing where that's equivalent: a second save of a team or
   preset replaces the first (keeping isNew), a delete of something never
   synced just cancels its create, and repeat roster/global adds of a name
   are dropped. Failed ops are left alone (they need a manual retry). */
function coalesceOp(queue, op){
  const same = o => !o.failed && o.userId === op.userId && o.kind === op.kind;
  const a = op.args;
  if (op.kind === "team.save" || op.kind === "preset.save"){
    const prev = queue.find(o => same(o) && o.args.id === a.id);
    if (prev) return queue.map(o => o === prev ? Object.assign({}, prev, { args: Object.assign({}, a, { isNew: prev.args.isNew || a.isNew }) }) : o);
  }
  if (op.kind === "team.delete" || op.kind === "preset.delete"){
    const saveKind = op.kind === "team.delete" ? "team.save" : "preset.save";
    const pendingNew = queue.find(o => !o.failed && o.userId === op.userId && o.kind === saveKind && o.args.id === a.id && o.args.isNew);
    if (pendingNew) return queue.filter(o => !(o.kind === saveKind && o.args.id === a.id && !o.failed));
    queue = queue.filter(o => !(o.kind === saveKind && o.args.id === a.id && !o.failed));
  }
  if ((op.kind === "roster.add" || op.kind === "global.add") && !a.someoneNew){
    const key = (a.name || "").trim().toLowerCase();
    if (queue.some(o => same(o) && !o.args.someoneNew && o.args.clubId === a.clubId && (o.args.name || "").trim().toLowerCase() === key)) return queue;
  }
  // A match edited after it was archived: the newest copy replaces the queued one.
  if (op.kind === "match"){
    const prev = queue.find(o => same(o) && o.args.id === a.id);
    if (prev) return queue.map(o => o === prev ? Object.assign({}, prev, { args: a }) : o);
  }
  // A tournament's settings: the latest pending update is the one that counts.
  if (op.kind === "tournament.update") queue = queue.filter(o => !(same(o) && o.args.id === a.id));
  return [...queue, op];
}
/* A club's server snapshot + this user's pending ops -> what the UI shows. */
function overlayClubData(club, ops){
  const c = JSON.parse(JSON.stringify(club));
  c.roster = c.roster || []; c.tournaments = c.tournaments || [];
  c.presets = Object.assign({ match: [], tournament: [], points: [] }, c.presets);
  ops.filter(o => !o.failed && o.args && o.args.clubId === c.id).forEach(o => {
    const a = o.args;
    if (o.kind === "tournament.create" && !c.tournaments.some(t => t.id === a.id)){
      c.tournaments.unshift({ id: a.id, name: a.name, created_at: new Date(o.createdAt).toISOString(), pending: true });
    } else if (o.kind === "preset.save"){
      const list = c.presets[a.kind] = (c.presets[a.kind] || []).filter(p => p.id !== a.id);
      list.push(Object.assign({}, a.preset, { id: a.id, pending: true }));
    } else if (o.kind === "preset.delete"){
      ["match", "tournament", "points"].forEach(k => { c.presets[k] = (c.presets[k] || []).filter(p => p.id !== a.id); });
    } else if (o.kind === "roster.add"){
      const key = a.name.trim().toLowerCase();
      if (a.someoneNew ? !c.roster.some(p => p.id && p.id === a.tempId) : !c.roster.some(p => p.name && p.name.toLowerCase() === key)){
        const d = a.details || {};
        c.roster.push({ id: a.tempId || null, name: a.name.trim(), nickname: d.nickname || null, jersey_no: parseJerseyNo(d.jersey_no), pending: true });
      }
    } else if (o.kind === "roster.addExisting"){
      if (!c.roster.some(p => p.id === a.playerId)) c.roster.push({ id: a.playerId, name: a.name, pending: true });
    } else if (o.kind === "roster.remove"){
      c.roster = c.roster.filter(p => p.id !== a.playerId);
    }
  });
  return c;
}
/* A tournament's server snapshot (or null, if it was created offline) +
   pending ops + this device's archived matches for it -> what the UI shows. */
function overlayTournamentData(t, ops, localMatches, tournamentId){
  const live = ops.filter(o => !o.failed && o.args);
  let out = t ? JSON.parse(JSON.stringify(t)) : null;
  if (!out){
    const created = live.find(o => o.kind === "tournament.create" && o.args.id === tournamentId);
    if (!created) return null;
    const a = created.args;
    out = { id: a.id, name: a.name, organizer_club_id: a.clubId, tournament_preset: a.preset, matches: [], teams: [], teams_unavailable: false, pending: true };
  }
  out.teams = out.teams || []; out.matches = out.matches || [];
  live.filter(o => o.kind === "tournament.update" && o.args.id === out.id).forEach(o => { out.tournament_preset = o.args.preset; });
  live.filter(o => o.args.tournamentId === out.id).forEach(o => {
    const a = o.args;
    if (o.kind === "team.save"){
      const row = { id: a.id, name: a.name, players: a.players, visiting: !!a.visiting, pending: true };
      const i = out.teams.findIndex(x => x.id === a.id);
      if (i >= 0) out.teams[i] = row; else out.teams.push(row);
    } else if (o.kind === "team.delete"){
      out.teams = out.teams.filter(x => x.id !== a.id);
    }
  });
  (localMatches || []).filter(m => m && m.tournamentId === out.id && m.clubId).forEach(m => {
    if (!out.matches.some(x => (x.data && x.data.id) === m.id || x.id === m.id)){
      out.matches.push({ id: m.id, data: m, played_at: new Date(m.completedAt || Date.now()).toISOString(), local: true });
    }
  });
  return out;
}
/* One line per queued change, for the sync sheet. */
function describeOp(op){
  const a = op.args || {};
  switch (op.kind){
    case "match": return `Match: ${a.data ? `${a.data.teamA} v ${a.data.teamB}` : "result"}`;
    case "club.create": return `New club “${a.name}”`;
    case "tournament.create": return `New tournament “${a.name}”`;
    case "tournament.update": return `${a.preset && a.preset.endedAt ? "End" : "Update"} tournament “${a.name || "tournament"}”`;
    case "team.save": return `${a.visiting ? "Visiting team" : "Team"} “${a.name}”`;
    case "team.delete": return `Delete team “${a.name || "team"}”`;
    case "preset.save": return `Preset “${(a.preset && a.preset.name) || "preset"}”`;
    case "preset.delete": return `Delete preset “${a.name || "preset"}”`;
    case "roster.add": return `Add ${a.name} to the club`;
    case "roster.addExisting": return `Add ${a.name || "player"} to the club`;
    case "roster.remove": return `Remove ${a.name || "player"} from the club`;
    case "global.add": return `Record visiting player ${a.name}`;
    default: return op.kind;
  }
}

let outbox = DB.load(OUTBOX_KEY) || [];         // [{ id, kind, args, userId, createdAt, attempts, failed, error }]
let cloudCache = DB.load(CLOUD_CACHE_KEY) || null; // { userId, profile, isAdmin, myClubs, clubs: {id: snapshot}, tournaments: {id: snapshot}, myPlayer }
let syncState = { running: false, lastSyncAt: null };
function saveOutbox(){ DB.save(OUTBOX_KEY, outbox); }
function saveCloudCache(){ DB.save(CLOUD_CACHE_KEY, cloudCache); }
function isOnline(){ return typeof navigator === "undefined" || navigator.onLine !== false; }

let supabaseClient = null; // set by initAuth() once supabase-js has loaded, if configured
let session = null;  // current Supabase auth session, or null when signed out / cloud unavailable
let profile = null;  // { id, display_name } row from `profiles` for the signed-in user
let isAdmin = false;  // whether the signed-in user has a row in `admin_users`

async function refreshProfileAndAdmin(){
  profile = null; isAdmin = false;
  if (!supabaseClient || !session) return;
  const cache = cacheFor();
  if (session.offline || !isOnline()){
    if (cache){ profile = cache.profile; isAdmin = !!cache.isAdmin; }
    return;
  }
  const [p, a] = await Promise.all([
    supabaseClient.from("profiles").select("id, display_name").eq("id", session.user.id).maybeSingle(),
    supabaseClient.from("admin_users").select("user_id").eq("user_id", session.user.id).maybeSingle()
  ]);
  if (isNetworkError(p.error, isOnline())){
    if (cache){ profile = cache.profile; isAdmin = !!cache.isAdmin; }
    return;
  }
  profile = p.data || null;
  isAdmin = !!a.data;
  if (cache){ cache.profile = profile; cache.isAdmin = isAdmin; saveCloudCache(); }
}

/* The per-user read cache; a different (or no) signed-in user gets a fresh
   one, so one account's club data is never shown to another. */
function cacheFor(){
  const uid = session && session.user && session.user.id;
  if (!uid) return null;
  if (!cloudCache || cloudCache.userId !== uid){
    cloudCache = { userId: uid, profile: null, isAdmin: false, myClubs: null, clubs: {}, tournaments: {} };
  }
  return cloudCache;
}

/* Every match of a club, kept for offline in IndexedDB -- not in the read
   cache. A match is ~12 KB and a club plays a few hundred a year, more than
   localStorage (about 5 MB a site, shared with the scorer's own state) can
   hold; and a full localStorage would make DB.save fall back to memory, so a
   match being scored could be lost on a reload. The read cache keeps the
   newest CLUB_CACHE_RECENT, which is what a browser without IndexedDB gets.
   Entries are { userId, savedAt, rows } by club id. Every call resolves (null
   when IndexedDB is missing, fails or hangs), so it can't block a club screen. */
const CLUB_CACHE_RECENT = 30;
/* One IndexedDB database with one key-value object store. */
function idbKeyStore(dbName, storeName){
  let opening = null;
  const settle = (p, ms) => Promise.race([p, new Promise(r => setTimeout(() => r(null), ms))]).catch(() => null);
  function open(){
    if (typeof indexedDB === "undefined" || !indexedDB) return Promise.resolve(null);
    if (!opening){
      opening = settle(new Promise(resolve => {
        const req = indexedDB.open(dbName, 1);
        req.onupgradeneeded = () => req.result.createObjectStore(storeName);
        req.onsuccess = () => resolve(req.result);
        req.onerror = req.onblocked = () => resolve(null);
      }), 3000).then(db => { if (!db) opening = null; return db; });
    }
    return opening;
  }
  function run(mode, fn){
    return settle(open().then(db => db && new Promise(resolve => {
      const tx = db.transaction(storeName, mode);
      const req = fn(tx.objectStore(storeName));
      tx.oncomplete = () => resolve(req.result === undefined ? null : req.result);
      tx.onerror = tx.onabort = () => resolve(null);
    })), 3000);
  }
  return {
    get: key => run("readonly", s => s.get(key)),
    put: (key, value) => run("readwrite", s => s.put(value, key)),
    del: key => run("readwrite", s => s.delete(key)),
    all: () => run("readonly", s => s.getAll()),
    clear: () => run("readwrite", s => s.clear())
  };
}
const clubMatchStore = idbKeyStore("cricket.lk.clubmatches", "clubs");
/* This phone's own copy of a club match deleted in the cloud (its archive
   entry and kept ball-by-ball log), by match id: { id, clubId, at, entry,
   logs }. A deleted match leaves the archive (forgetDeletedMatches); if an
   admin restores it within the 7 days (supabase/026), it comes back from
   here (recoverRestoredMatches) and can still be edited on this phone.
   IndexedDB, not localStorage: a deleted tournament can be dozens of
   matches. Not cleared on sign-out: these are the phone's own matches, like
   state.matchHistory. Older than DELETED_STASH_DAYS, they're dropped. */
const deletedMatchStash = idbKeyStore("cricket.lk.deletedmatches", "matches");
const TRASH_DAYS = 7;
const DELETED_STASH_DAYS = TRASH_DAYS + 1;
function myOps(){
  const uid = session && session.user && session.user.id;
  return uid ? outbox.filter(o => o.userId === uid) : [];
}
function pendingCount(){ return myOps().filter(o => !o.failed).length; }
function failedCount(){ return myOps().filter(o => o.failed).length; }

/* The last session supabase-js stored, read straight from storage. Offline,
   an expired access token can't be refreshed, so getSession() comes back
   empty even though the user is signed in on this device -- this keeps them
   signed in (session.offline = true) until the network returns. Only the
   user object is used offline; no request is made with it. */
function storedOfflineSession(){
  try {
    const ref = new URL(SUPABASE_URL).hostname.split(".")[0];
    const raw = DB.rawBackend ? DB.rawBackend.getItem(`sb-${ref}-auth-token`) : null;
    const parsed = raw ? JSON.parse(raw) : null;
    const s = parsed && (parsed.currentSession || parsed);
    return s && s.user && s.user.id ? { user: s.user, offline: true } : null;
  } catch (_){ return null; }
}

/* Everything that writes to the club's cloud data comes through here (see
   the "offline-first" note above). Returns { ok, queued?, ...result } or
   { error }. */
async function submitCloudOp(kind, args){
  if (!supabaseClient || !session) return { error: "Sign in to save this to the club." };
  const op = { id: newUuid(), kind, args, userId: session.user.id, createdAt: Date.now(), attempts: 0, failed: false, error: null };
  if (session.offline || !isOnline() || pendingCount() > 0){ enqueueOp(op); return { ok: true, queued: true }; }
  const res = await executeOp(op);
  if (res.network){ enqueueOp(op); return { ok: true, queued: true }; }
  if (!res.error) afterOpSucceeded(op, res);
  return res;
}
function enqueueOp(op){
  outbox = coalesceOp(outbox, op);
  saveOutbox();
  scheduleSync();
}
let syncTimer = null;
function scheduleSync(delay){
  clearTimeout(syncTimer);
  syncTimer = setTimeout(syncNow, delay == null ? 400 : delay);
}

/* Run one op against Supabase. { ok, ... } | { error } | { network: true }. */
async function executeOp(op){
  const run = OP_HANDLERS[op.kind];
  if (!run) return { error: `Unknown change type "${op.kind}".` };
  try {
    const res = await run(op.args, op);
    if (res && res.error && isNetworkError(res.error, isOnline())) return { network: true };
    if (res && res.error) return { error: typeof res.error === "string" ? res.error : res.error.message };
    return Object.assign({ ok: true }, res || {});
  } catch (err){
    return isNetworkError(err, isOnline()) || !err.code ? { network: true } : { error: err.message };
  }
}
const dupId = err => err && err.code === "23505" && /pkey/i.test(err.message || "");
const OP_HANDLERS = {
  "match": async (a, op) => {
    const { error } = await supabaseClient.from("matches").upsert({
      id: a.id, club_id: a.clubId, match_type: a.matchType || "practice", level: "local",
      opponent_name: a.opponentName || null, tournament_id: a.tournamentId || null,
      // A temp id still here (its add failed) never reaches the cloud: that name
      // counts by name until the database links it.
      created_by: op.userId, data: a.data && a.data.playerIds ? Object.assign({}, a.data, { playerIds: withoutTempIds(a.data.playerIds) }) : a.data,
      played_at: a.playedAt
    });
    return { error };
  },
  "club.create": async (a, op) => {
    let { error } = await supabaseClient.from("clubs").insert({ id: a.id, name: a.name, created_by: op.userId });
    if (error && !dupId(error)) return { error };
    ({ error } = await supabaseClient.from("club_members").insert({ club_id: a.id, user_id: op.userId, role: "owner" }));
    return { error: error && error.code !== "23505" ? error : null };
  },
  "tournament.create": async (a, op) => {
    const { error } = await supabaseClient.from("tournaments").insert({ id: a.id, name: a.name, organizer_club_id: a.clubId, tournament_preset: a.preset, created_by: op.userId });
    return { error: error && !dupId(error) ? error : null };
  },
  "tournament.update": async a => {
    const { error } = await supabaseClient.from("tournaments").update({ tournament_preset: a.preset }).eq("id", a.id);
    return { error };
  },
  "team.save": async (a, op) => {
    const waiting = (a.players || []).find(p => String(p.id).startsWith(TEMP_ID_PREFIX));
    if (waiting) return { error: `Waiting for ${waiting.name} to be added to the club first.` };
    const row = { name: a.name, players: a.players, visiting: !!a.visiting };
    const insert = () => supabaseClient.from("tournament_teams").insert({ ...row, id: a.id, tournament_id: a.tournamentId, club_id: a.clubId, created_by: op.userId });
    const update = () => supabaseClient.from("tournament_teams").update(row).eq("id", a.id).eq("tournament_id", a.tournamentId).select("id");
    const save = async () => {
      let error, data;
      if (a.isNew){
        ({ error } = await insert());
        if (dupId(error)) ({ error } = await update());
      } else {
        // An update that matches no row (its create never made it) becomes an insert.
        ({ data, error } = await update());
        if (!error && data && !data.length) ({ error } = await insert());
      }
      return error;
    };
    let error = await save();
    // 018 not run: a club side saves as before; a visiting team can't.
    if (visitingColumnMissing(error)){
      if (a.visiting) return { error: VISITING_NEEDS_018 };
      delete row.visiting;
      error = await save();
    }
    if (error && error.code === "23505") return { error: "This tournament already has a team with that name." };
    return { error: error ? (cloudTableMissing(error, "012_tournament_teams.sql") || error) : null };
  },
  "team.delete": async a => {
    const { error } = await supabaseClient.from("tournament_teams").delete().eq("id", a.id).eq("tournament_id", a.tournamentId);
    return { error: error ? (cloudTableMissing(error, "012_tournament_teams.sql") || error) : null };
  },
  "preset.save": async a => {
    const insert = () => supabaseClient.from("club_presets").insert({ id: a.id, club_id: a.clubId, kind: a.kind, preset: a.preset });
    const update = () => supabaseClient.from("club_presets").update({ preset: a.preset }).eq("id", a.id).eq("club_id", a.clubId).select("id");
    let error, data;
    if (a.isNew){
      ({ error } = await insert());
      if (dupId(error)) ({ error } = await update());
    } else {
      ({ data, error } = await update());
      if (!error && data && !data.length) ({ error } = await insert());
    }
    // Points presets need the 'points' kind (supabase/016); before it the check constraint refuses them.
    if (error && error.code === "23514" && a.kind === "points"){
      return { error: { message: "Points presets need supabase/016_points_presets.sql — run it in the Supabase SQL editor.", code: error.code } };
    }
    return { error };
  },
  "preset.delete": async a => {
    const { error } = await supabaseClient.from("club_presets").delete().eq("id", a.id).eq("club_id", a.clubId);
    return { error };
  },
  "roster.add": async a => {
    const { data, error } = await supabaseClient.rpc("add_player_to_club", Object.assign({ _club_id: a.clubId, _name: a.name.trim() }, a.someoneNew ? { _new: true } : {}));
    if (error) return { error: cloudSqlMissing(error, "supabase/005_add_player_to_club.sql") ? { message: cloudSqlMissing(error, "supabase/005_add_player_to_club.sql"), code: error.code } : error };
    // Before 009 the RPC returned a bare uuid (and the caller always owned the row).
    const id = data && typeof data === "object" ? data.id : data;
    const created = data && typeof data === "object" ? !!data.created : true;
    if (created && a.phone !== undefined && (a.phone || a.nic)){
      const r = await updatePlayerProfile(id, a.phone, a.nic);
      if (r && r.error) return { id, created, partial: `Added, but couldn't save the contact details: ${r.error}` };
    }
    if (created && a.details && playerHasDetails(a.details)){
      const r = await updatePlayerDetails(id, a.details);
      if (r && r.error) return { id, created, partial: `Added, but couldn't save the other details: ${r.error}` };
    }
    return { id, created };
  },
  "roster.addExisting": async a => {
    const { error } = await supabaseClient.from("club_rosters").insert({ club_id: a.clubId, player_id: a.playerId });
    return { error: error && error.code === "23505" ? null : error };
  },
  "roster.remove": async a => {
    const { data, error } = await supabaseClient.from("club_rosters").delete().eq("club_id", a.clubId).eq("player_id", a.playerId).select("player_id");
    if (error) return { error };
    // RLS turns a non-member's delete into "0 rows", not an error. Already
    // gone (e.g. removed on another device) counts as done too.
    return data && data.length ? {} : (a.mustExist ? { error: "Couldn't remove this player — only this club's admins can." } : {});
  },
  "global.add": async a => {
    let { data, error } = await supabaseClient.rpc("ensure_global_player", Object.assign({ _name: a.name.trim(), _club_id: a.clubId || null }, a.someoneNew ? { _new: true } : {}));
    if (error && error.code === "PGRST202") ({ data, error } = await supabaseClient.rpc("ensure_global_player", { _name: a.name.trim() }));
    // The visitor's platform id (a uuid; older servers may return nothing).
    const id = data && typeof data === "object" ? data.id : data;
    return error ? { error } : { id: typeof id === "string" ? id : null };
  }
};
/* A roster add that was queued offline got a temp id; once the server hands
   back the real one, rewrite every reference (later queued ops, caches,
   the open team editor) so nothing ever stores the temp id in the cloud. */
function afterOpSucceeded(op, res){
  if ((op.kind === "roster.add" || op.kind === "global.add") && op.args.tempId && res.id) remapTempId(op.args.tempId, res.id);
}
function remapTempId(from, to){
  // In place (not a new array): syncNow may be part-way through the queue.
  outbox.forEach(o => { o.args = replaceIdDeep(o.args, from, to); }); saveOutbox();
  if (cloudCache){ cloudCache = replaceIdDeep(cloudCache, from, to); saveCloudCache(); }
  if (ui.club) ui.club = replaceIdDeep(ui.club, from, to);
  if (ui.clubTournament) ui.clubTournament = replaceIdDeep(ui.clubTournament, from, to);
  if (ui.tournamentTeamEdit) ui.tournamentTeamEdit = replaceIdDeep(ui.tournamentTeamEdit, from, to);
  // Matches on this device that recorded the player under the temp id (match.playerIds).
  if (typeof state !== "undefined" && state){
    if (state.match) state.match = replaceIdDeep(state.match, from, to);
    if (state.snapshots) state.snapshots = state.snapshots.map(snap => replaceIdDeep(snap, from, to));
    if (state.matchHistory) state.matchHistory = replaceIdDeep(state.matchHistory, from, to);
    if (typeof save === "function") save();
  }
}

/* Replay this user's queue in order. Stops at the first network failure (it
   will be retried); a real database error marks that op failed and moves on
   -- failed ops wait in the sync sheet for Retry or Discard. */
let lastSessionUpgrade = 0;
async function syncNow(){
  // Online again but still on the stored offline user: get a real session
  // first (throttled, so a failing refresh can't spin).
  if (session && session.offline && isOnline() && Date.now() - lastSessionUpgrade > 30000){
    lastSessionUpgrade = Date.now();
    handleBackOnline();
    return;
  }
  if (syncState.running || !supabaseClient || !session || session.offline || !isOnline()) return;
  const due = () => myOps().filter(o => !o.failed);
  if (!due().length) return;
  syncState.running = true; render();
  let changed = false, stalled = false;
  const tried = new Set();
  // Re-read the queue each step: a success can rewrite later ops (temp ids),
  // and new ops can be queued while this runs.
  for (let op = due()[0]; op && !tried.has(op.id); op = due().find(o => !tried.has(o.id))){
    tried.add(op.id);
    const res = await executeOp(op);
    if (res.network){ stalled = true; break; }
    op.attempts++;
    if (res.error){ op.failed = true; op.error = res.error; }
    else { afterOpSucceeded(op, res); outbox = outbox.filter(o => o.id !== op.id); changed = true; }
    saveOutbox();
  }
  syncState.running = false; syncState.lastSyncAt = Date.now();
  if (!stalled && due().some(o => !tried.has(o.id))) scheduleSync(0);    // more were queued while this ran
  if (changed) await refreshAfterSync();
  render();
}
/* Re-read whatever club data is on screen, now that the server has it. */
async function refreshAfterSync(){
  const jobs = [];
  if (ui.myClubs) jobs.push(fetchMyClubs());
  if (ui.club) jobs.push(fetchClubDetail(ui.club.id));
  if (ui.clubTournament) jobs.push(fetchClubTournamentDetail(ui.clubTournament.id));
  await Promise.all(jobs.map(j => j.catch(() => {})));
}
function retryFailedOps(ids){
  outbox.forEach(o => { if (ids.includes(o.id)){ o.failed = false; o.error = null; } });
  saveOutbox(); scheduleSync(0); render();
}
function discardOp(id){
  outbox = outbox.filter(o => o.id !== id); saveOutbox();
  refreshAfterSync().then(render);
}

/* --- coming back from an auth email ---
   A confirmation link goes to Supabase's /verify, which confirms the email
   and sends the browser back to authRedirectUrl() with ?code=… (PKCE), or
   ?error=…/#error=… (expired or already used). Links sent before PKCE carry
   #access_token=… instead. The router rewrites the hash on the first
   render, before supabase-js has even loaded, so boot.js takes this out of
   the URL first (takeAuthReturn) and initAuth finishes it. */
const AUTH_RETURN_KEYS = ["code", "error", "error_code", "error_description", "access_token", "refresh_token", "expires_at", "expires_in", "token_type", "type", "provider_token", "provider_refresh_token"];
/* Pure: what an auth redirect left in the URL, and the URL without it.
   null when there's nothing. A hash that is an app route ("#/…") is kept;
   one holding auth parameters is dropped. */
function parseAuthReturn(search, hash){
  const q = new URLSearchParams(search || "");
  const h = hash && !/^#\/?$/.test(hash) && !hash.startsWith("#/") ? new URLSearchParams(hash.slice(1)) : null;
  const get = k => q.get(k) || (h && h.get(k)) || null;
  const ret = {
    code: get("code"),
    accessToken: get("access_token"), refreshToken: get("refresh_token"),
    error: get("error_code") || get("error"), errorText: get("error_description")
  };
  if (!ret.code && !(ret.accessToken && ret.refreshToken) && !ret.error) return null;
  AUTH_RETURN_KEYS.forEach(k => q.delete(k));
  const rest = q.toString();
  ret.cleanSearch = rest ? "?" + rest : "";
  ret.cleanHash = h ? "" : (hash || "");
  return ret;
}
/* Boot: take an auth redirect out of the address bar (so the code never
   sits in history or a shared link) and hand it to initAuth. */
function takeAuthReturn(){
  if (GUEST_EDITION) return null;
  const ret = parseAuthReturn(location.search, location.hash);
  if (ret) history.replaceState(history.state, "", location.pathname + ret.cleanSearch + ret.cleanHash);
  return ret;
}
/* Signs in with the returned code (or old-style tokens). Returns the
   session, or null. Either way authNotice says what happened. The email is
   confirmed whenever a code came back: /verify does that before redirecting.
   So a code that can't be exchanged (link opened in another browser, which
   doesn't hold this sign-up's PKCE verifier, or opened twice) still means
   "confirmed, now sign in". */
async function finishAuthReturn(ret){
  let s = null;
  if (!ret.error){
    try {
      const res = ret.code
        ? await supabaseClient.auth.exchangeCodeForSession(ret.code)
        : await supabaseClient.auth.setSession({ access_token: ret.accessToken, refresh_token: ret.refreshToken });
      s = (res && res.data && res.data.session) || null;
    } catch (_){}
  }
  if (s){
    authNotice = { view: "account", icon: "✅", title: "Email confirmed", text: "You're signed in." };
    return s;
  }
  authNotice = ret.error
    ? { view: "signIn", icon: "⚠️", title: "That link didn't work", text: /expired/i.test(ret.error + " " + (ret.errorText || ""))
        ? "It has expired. Sign in below: if your email isn't confirmed yet, you can get a new link."
        : "It may have been used already. Sign in below: if your email isn't confirmed yet, you can get a new link." }
    : { view: "signIn", icon: "✅", title: "Email confirmed", text: "Sign in to continue." };
  state.view = "signIn"; save();
  return null;
}

async function initAuth(authReturn){
  if (GUEST_EDITION || !SUPABASE_URL || !SUPABASE_ANON_KEY) return; // the guest edition, or cloud not configured on this deployment
  let lib;
  // supabase-js comes from the service worker's cache when offline (sw.js);
  // without it (first ever visit offline) stay in guest mode.
  try { lib = await loadSupabaseLib(); } catch (_){ return; }
  supabaseClient = lib.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    // PKCE: an email link comes back as ?code=… (the hash is the app's own
    // route). The URL is read once at boot (takeAuthReturn), so supabase-js
    // doesn't look at it itself -- see finishAuthReturn.
    auth: { storage: makeCloudAuthStorage(), persistSession: true, autoRefreshToken: true, flowType: "pkce", detectSessionInUrl: false },
    // Every Supabase request (data, RPC, auth) goes through trackedFetch, so
    // the loading indicators know when the network is busy -- see "activity".
    global: { fetch: trackedFetch }
  });
  // Opened from a confirmation email: sign in with it first.
  const returned = authReturn ? await finishAuthReturn(authReturn) : null;
  // Offline, getSession() can sit retrying a token refresh for a long time,
  // so don't wait on it: use the stored user straight away (session.offline)
  // and let the real session replace it once the network is back.
  const stored = storedOfflineSession();
  let real = null;
  if (isOnline() || !stored){
    real = await Promise.race([
      supabaseClient.auth.getSession().then(r => (r && r.data && r.data.session) || null).catch(() => null),
      new Promise(res => setTimeout(() => res(undefined), 2500))
    ]);
  }
  session = returned || real || (real === null && isOnline() ? null : stored);
  await refreshProfileAndAdmin();
  if (returned){ state.view = "account"; save(); }
  render();
  supabaseClient.auth.onAuthStateChange((event, newSession) => {
    // Offline, a failed token refresh isn't a sign-out: keep the stored user.
    if (!newSession && event !== "SIGNED_OUT" && session && session.offline) return;
    session = newSession;
    refreshProfileAndAdmin().then(() => { render(); scheduleSync(); });
  });
  scheduleSync(0);
}

/* Back online: swap an offline session for a real (refreshed) one, then sync. */
async function handleBackOnline(){
  if (supabaseClient && session && session.offline){
    lastSessionUpgrade = Date.now();
    try {
      const real = await Promise.race([
        supabaseClient.auth.getSession().then(r => (r && r.data && r.data.session) || null),
        new Promise(res => setTimeout(() => res(undefined), 8000))
      ]);
      if (real){ session = real; await refreshProfileAndAdmin(); }
    } catch (_){}
  }
  render();
  if (!(session && session.offline)) scheduleSync(0);
}

async function handleSignOut(){
  if (!supabaseClient) return;
  const n = pendingCount() + failedCount();
  if (n){
    askConfirm({
      title: "Sign out with unsynced changes?", icon: "☁",
      body: `<p>${n} change${n === 1 ? " hasn't" : "s haven't"} reached the cloud yet. ${n === 1 ? "It stays" : "They stay"} on this device and sync${n === 1 ? "s" : ""} the next time you sign in to this account here.</p>`,
      confirmLabel: "Sign out anyway", tone: "primary",
      onConfirm: () => doSignOut()
    });
    return;
  }
  doSignOut();
}
async function doSignOut(){
  // Local first: supabase-js' own sign-out can wait behind a stuck token
  // refresh offline, and the device must be cleared regardless.
  const client = supabaseClient;
  session = null; profile = null; isAdmin = false; authNotice = null;
  // The read cache holds members-only club data (rosters, teams) -- never
  // leave it for whoever uses this device next. Queued changes stay, tagged
  // with their user, until that user signs in again.
  cloudCache = null; DB.clear(CLOUD_CACHE_KEY); clubMatchStore.clear();
  state.view = "home";
  state.activeClubId = null; state.viewClubId = null; state.viewTournamentId = null;
  ui.identity = null; ui.premier = null;
  ui.myClubs = null; ui.club = null; ui.currentClubId = null; // don't leak the previous account's clubs to whoever signs in next
  save(); render();
  try {
    // scope "local" never needs the network; online, also revoke the refresh token.
    await client.auth.signOut(isOnline() ? undefined : { scope: "local" });
  } catch (_){}
  if (!isOnline()){ try { const ref = new URL(SUPABASE_URL).hostname.split(".")[0]; DB.rawBackend && DB.rawBackend.removeItem(`sb-${ref}-auth-token`); } catch (_){} }
}

/* --- clubs (Milestone 2): a signed-in user's clubs, roster, and synced
   matches. Players are global (see supabase/002_clubs.sql) -- a club's
   "roster" is just a club_rosters join, not a copy of the player. There
   is deliberately no synced "team" entity for a club's own matches; see
   CLAUDE.md's "Cloud accounts & Supabase" section. ------------------- */

async function fetchMyClubs(){
  if (!supabaseClient || !session) { ui.myClubs = []; return; }
  const cache = cacheFor();
  let list = null;
  if (!session.offline && isOnline()){
    const [{ data, error }, played] = await Promise.all([
      supabaseClient.from("club_members").select("role, clubs(id, name)").eq("user_id", session.user.id),
      // Clubs this user plays for as a claimed player, read only (supabase/020;
      // an error just means it isn't run yet).
      Promise.resolve().then(() => supabaseClient.rpc("my_player_clubs")).catch(e => ({ error: e }))
    ]);
    if (!error){
      list = data.map(r => ({ id: r.clubs.id, name: r.clubs.name, role: r.role }));
      if (!played.error) (played.data || []).forEach(c => { if (!list.some(x => x.id === c.id)) list.push({ id: c.id, name: c.name, role: "player" }); });
      cache.myClubs = list; saveCloudCache();
    }
    else if (!isNetworkError(error, isOnline())) list = [];
  }
  if (!list) list = (cache && cache.myClubs) || [];
  // Clubs created offline show up straight away.
  myOps().filter(o => o.kind === "club.create" && !o.failed && !list.some(c => c.id === o.args.id))
    .forEach(o => list = [...list, { id: o.args.id, name: o.args.name, role: "owner", pending: true }]);
  ui.myClubs = list;
}

async function createClub(name){
  if (!supabaseClient || !session) return null;
  const id = newUuid();
  const res = await submitCloudOp("club.create", { id, name });
  if (res.error) return { error: res.error };
  return { club: { id, name }, queued: !!res.queued };
}

/* Members, then their display names in a second query: PostgREST can't embed
   profiles_public in club_members (both only reference auth.users, and a view
   carries no FK), so "club_members?select=...,profiles_public(...)" is a 400. */
async function fetchClubMembers(clubId){
  const { data: rows, error } = await supabaseClient.from("club_members").select("user_id, role").eq("club_id", clubId);
  if (error || !rows) return { data: [] };
  const ids = rows.map(r => r.user_id);
  const { data: names } = ids.length
    ? await supabaseClient.from("profiles_public").select("id, display_name").in("id", ids)
    : { data: [] };
  const byId = new Map((names || []).map(n => [n.id, n.display_name]));
  return { data: rows.map(r => ({ userId: r.user_id, role: r.role, displayName: byId.get(r.user_id) || "—" })) };
}

/* Offline: the read cache's newest matches, plus the older ones from
   clubMatchStore. Both were written by the same fetch; should the store's
   copy be older (its write failed), the cache's rows still win and a match
   the cloud has since deleted stays out. */
async function offlineClubMatches(clubId, cache, cached){
  const recent = cached.matches || [];
  const stored = await clubMatchStore.get(clubId);
  if (!stored || stored.userId !== cache.userId || !Array.isArray(stored.rows)) return recent;
  const have = new Set(recent.map(r => r.id));
  const gone = new Set(cached.deletedMatchIds || []);
  const older = stored.rows.filter(r => !have.has(r.id) && !gone.has(r.id));
  return recent.concat(older).sort((a, b) => String(b.played_at || "").localeCompare(String(a.played_at || "")));
}
async function fetchClubDetail(clubId){
  ui.clubBusy = true;
  const cache = cacheFor();
  let server = null;
  if (supabaseClient && session && !session.offline && isOnline()){
    try { server = await fetchClubDetailFromServer(clubId); } catch (_){ server = null; }
  }
  if (server && cache){
    // The read cache keeps the newest matches only, small enough never to
    // crowd out the scorer's state; all of them go to clubMatchStore.
    const savedAt = Date.now();
    cache.clubs[clubId] = Object.assign({}, server, { matches: server.matches.slice(0, CLUB_CACHE_RECENT), savedAt });
    saveCloudCache();
    clubMatchStore.put(clubId, { userId: cache.userId, savedAt, rows: server.matches });
  }
  // Matches deleted in the cloud leave this device's archive too (supabase/015),
  // and come back to it if an admin restores them (supabase/026).
  if (server && forgetDeletedMatches(server.deletedMatchIds)) save();
  if (server && await recoverRestoredMatches(clubId, server.matches.map(r => r.id))) save();
  let base = server || (cache && cache.clubs[clubId]) || { id: clubId, name: (ui.myClubs || []).find(c => c.id === clubId)?.name || "", members: [], roster: [], matches: [], tournaments: [], invites: [], presets: { match: [], tournament: [] } };
  if (!server && cache) base = Object.assign({}, base, { matches: await offlineClubMatches(clubId, cache, base) });
  ui.club = Object.assign(overlayClubData(base, myOps()), { fromCache: !server });
  ui.clubBusy = false;
}
/* Every match of a club, newest first, a page at a time. It used to ask for
   the newest 50 only, so a device that hadn't scored the older ones (a
   browser, a second phone) showed and counted 50 while the cloud had more --
   club Stats, records and profiles were short too. The first page asks for
   the total; later pages follow until it's reached (or a page comes back
   empty, so a smaller server row limit can't loop). Returns a result shaped
   like a single query's, so the network-error check above still applies. */
const CLUB_MATCH_PAGE = 100;
async function fetchClubMatchRows(clubId){
  const page = (from, count) => supabaseClient.from("matches")
    .select("id, match_type, data, played_at", count ? { count: "exact" } : undefined)
    .eq("club_id", clubId).order("played_at", { ascending: false }).order("id")
    .range(from, from + CLUB_MATCH_PAGE - 1);
  const first = await page(0, true);
  if (first.error) return first;
  const all = [...(first.data || [])];
  const total = first.count == null ? Infinity : first.count;
  let last = first.data || [];
  while (last.length && all.length < total){
    const next = await page(all.length, false);
    if (next.error) return { data: all, error: next.error };
    last = next.data || [];
    all.push(...last);
  }
  return { data: all, error: null };
}
async function fetchClubDetailFromServer(clubId){
  const [clubRes, members, rosterRes, matchesRes, tournamentsRes, presetsRes, invitesRes, deletedRes, trashRes] = await Promise.all([
    supabaseClient.from("clubs").select("id, name").eq("id", clubId).single(),
    fetchClubMembers(clubId),
    fetchRosterRows(clubId),
    fetchClubMatchRows(clubId),
    supabaseClient.from("tournaments").select("id, name, created_at").eq("organizer_club_id", clubId).order("created_at", { ascending: false }),
    supabaseClient.from("club_presets").select("id, kind, preset").eq("club_id", clubId).order("created_at"),
    // Pending admin invites (supabase/014); an error just means it isn't run yet.
    supabaseClient.from("club_invites").select("id, email, created_at").eq("club_id", clubId).order("created_at"),
    // Ids of this club's matches deleted in the cloud (supabase/015); an error just means it isn't run yet.
    supabaseClient.from("deleted_matches").select("id").eq("club_id", clubId),
    // Recently deleted (supabase/026): admins only; anyone else gets no rows.
    fetchClubTrashRows(clubId)
  ]);
  if ([clubRes, rosterRes, matchesRes].some(r => isNetworkError(r.error, isOnline()))) return null;
  const presetRows = presetsRes.data || [];
  return {
    id: clubId,
    name: clubRes.data ? clubRes.data.name : "",
    members: (members && members.data) || [],
    roster: (rosterRes.data || []).map(r => r.players_public).filter(Boolean),
    matches: matchesRes.data || [],
    tournaments: tournamentsRes.data || [],
    invites: invitesRes.error ? [] : (invitesRes.data || []),
    deletedMatchIds: deletedRes.error ? [] : (deletedRes.data || []).map(r => r.id),
    trash: trashRes.error ? [] : trashRes.data,
    trash_unavailable: !!cloudSqlMissing(trashRes.error, ""),
    // This club's own presets (club_presets), same shape as the guest ones
    // plus the row id -- never mixed with state.matchPresets/tournamentPresets.
    presets: {
      match: presetRows.filter(r => r.kind === "match").map(r => Object.assign({}, r.preset, { id: r.id })),
      tournament: presetRows.filter(r => r.kind === "tournament").map(r => Object.assign({}, r.preset, { id: r.id })),
      // MVP points presets (supabase/016): the one marked inUse counts the club's stats.
      points: presetRows.filter(r => r.kind === "points").map(r => Object.assign({}, r.preset, { id: r.id }))
    }
  };
}

async function createClubTournament(clubId, name, tournamentPreset){
  if (!supabaseClient || !session) return null;
  const id = newUuid();
  const res = await submitCloudOp("tournament.create", { id, clubId, name, preset: tournamentPreset });
  if (res.error) return { error: res.error };
  return { tournament: { id, name, organizer_club_id: clubId, tournament_preset: tournamentPreset }, queued: !!res.queued };
}

/* Saves a club tournament's settings -- today just tournament_preset, which
   also carries endedAt (an ended tournament, see the Summary tab). */
async function updateClubTournament(t, { preset }){
  const res = await submitCloudOp("tournament.update", { id: t.id, clubId: t.organizer_club_id, name: t.name, preset });
  return res.error ? { error: res.error } : { ok: true, queued: !!res.queued };
}

/* --- Deleting a club match or tournament: Recently deleted (supabase/026).
   A club admin's delete moves it into the club's Recently deleted (the
   Admins screen), where any admin of the club can restore it for TRASH_DAYS;
   then the server purges it. The server checks the role again. Online-only:
   the server moves the rows there and then. A delete leaves this phone's
   archive too (forgetDeletedMatches keeps a copy for a restore).

   Why one can't be deleted yet, or null. A match: this phone still has an
   upload of it waiting (the cloud doesn't have that version yet), or it's
   open here (on Result, being edited from history, its super over being
   played). */
function matchDeleteBlock(m, ops, current){
  if (!m || !m.id || !m.clubId) return "Only a club match can be deleted.";
  if ((ops || []).some(o => o.kind === "match" && o.args && o.args.id === m.id)) return "It's still waiting to sync from this phone. Once it has, it can be deleted.";
  if (current && (current.archivedId === m.id || current.reopenedFrom === m.id || (current.superOverOf && current.superOverOf.id === m.id))) return "It's open on this phone. Leave it first.";
  return null;
}
/* A tournament (its matches go with it): one of them still waiting to sync
   from this phone, or open here. */
function tournamentDeleteBlock(t, ops, liveMatch){
  if ((ops || []).some(o => o.kind === "match" && o.args && o.args.tournamentId === t.id)) return "A match in it is still waiting to sync from this phone. Once it has, it can be deleted.";
  if (liveMatch && liveMatch.tournamentId === t.id) return liveMatch.status !== "complete"
    ? "A match in it is being scored on this phone. Finish or cancel it first." : "A match in it is open on this phone. Leave it first.";
  return null;
}
/* After a delete: the matches leave this phone's archive and the read
   cache, and whatever is loaded, so no list shows them while the club
   reloads. */
function dropDeletedMatchesHere(clubId, ids){
  if (!ids.length) return;
  if (forgetDeletedMatches(ids)) save();
  const gone = new Set(ids), keep = rows => (rows || []).filter(r => !gone.has(r.id));
  const cache = cacheFor();
  if (cache){
    const c = cache.clubs[clubId];
    if (c){ c.matches = keep(c.matches); c.deletedMatchIds = [...new Set((c.deletedMatchIds || []).concat(ids))]; }
    Object.values(cache.tournaments).forEach(t => { if (t && t.matches) t.matches = keep(t.matches); });
    saveCloudCache();
  }
  if (ui.club && ui.club.id === clubId) ui.club.matches = keep(ui.club.matches);
  if (ui.clubTournament && ui.clubTournament.matches) ui.clubTournament.matches = keep(ui.clubTournament.matches);
}
async function deleteClubMatch(m, reason){
  if (!supabaseClient || !session) return { error: "Sign in to delete it." };
  const block = matchDeleteBlock(m, myOps(), state.match);
  if (block) return { error: block };
  const offline = needsInternet(); if (offline) return offline;
  const { data, error } = await supabaseClient.rpc("delete_club_match", { _match_id: m.id, _reason: reason || null });
  if (error) return { error: cloudSqlMissing(error, "supabase/026_recently_deleted.sql") || error.message };
  if (!data || data.status !== "deleted") return { error: "This match isn't in the cloud, so there's nothing to delete there." };
  dropDeletedMatchesHere(m.clubId, [m.id]);
  return { ok: true };
}
/* What an admin sees in Recently deleted (newest first). Anyone else gets no
   rows; before 026 the RPC is missing (trash_unavailable). */
async function fetchClubTrashRows(clubId){
  try {
    const { data, error } = await supabaseClient.rpc("club_trash_list", { _club_id: clubId });
    if (error) return { data: [], error };
    return { error: null, data: (data || []).map(r => ({
      id: r.id, kind: r.kind, itemId: r.item_id, summary: r.summary || {}, reason: r.reason || "",
      deletedByName: r.deleted_by_name || "", deletedAt: r.deleted_at, purgeAfter: r.purge_after })) };
  } catch (err){ return { data: [], error: err }; }
}
/* Puts an item back (supabase/026). The caller reloads the club, which also
   brings this phone's own copies of its matches back (recoverRestoredMatches). */
async function restoreClubTrash(clubId, item){
  if (!supabaseClient || !session) return { error: "Sign in to restore it." };
  const offline = needsInternet(); if (offline) return offline;
  const { data, error } = await supabaseClient.rpc("restore_club_trash", { _trash_id: item.id });
  if (error) return { error: cloudSqlMissing(error, "supabase/026_recently_deleted.sql") || error.message };
  if (!data || data.status !== "restored") return { error: "It's no longer in Recently deleted: another admin restored it, or its 7 days are up." };
  const back = new Set(data.matchIds || []);
  const cache = cacheFor(), c = cache && cache.clubs[clubId];
  if (c){
    c.trash = (c.trash || []).filter(x => x.id !== item.id);
    c.deletedMatchIds = (c.deletedMatchIds || []).filter(id => !back.has(id));
    saveCloudCache();
  }
  if (ui.club && ui.club.id === clubId) ui.club.trash = (ui.club.trash || []).filter(x => x.id !== item.id);
  return { ok: true };
}
/* `queue` without this user's ops for tournament `id` (its create, settings
   and teams), failed ones too: they'd only fail against a deleted tournament. */
function dropTournamentOps(queue, id, userId){
  return queue.filter(o => !(o.userId === userId && o.args && (
    ((o.kind === "tournament.create" || o.kind === "tournament.update") && o.args.id === id)
    || ((o.kind === "team.save" || o.kind === "team.delete") && o.args.tournamentId === id))));
}
/* Online-only (the server moves it, its teams and its matches into Recently
   deleted there and then), except for a tournament made offline and never
   synced: dropping its queued ops is the whole delete, and there's nothing
   to restore. Then it and its matches leave the read cache, the loaded club
   and this phone's archive, so Home's list doesn't show it while the club
   reloads. With matches, it's guarded (supabase/027): `expectedMatches` is
   how many the admin was shown (the server refuses if the cloud has another
   count, e.g. a match synced from another phone since), and a reason is
   required. An empty one sends no count, so it works on 026 alone. */
async function deleteClubTournament(t, reason, expectedMatches){
  if (!supabaseClient || !session) return { error: "Sign in to delete it." };
  const block = tournamentDeleteBlock(t, myOps(), state.match);
  if (block) return { error: block };
  const guarded = expectedMatches > 0;
  if (guarded && !String(reason || "").trim()) return { error: "Give a reason to delete a tournament that has matches." };
  const uid = session.user.id, clubId = t.organizer_club_id;
  const unsynced = outbox.some(o => o.userId === uid && o.kind === "tournament.create" && o.args && o.args.id === t.id);
  let matchIds = [];
  if (!unsynced){
    const offline = needsInternet(); if (offline) return offline;
    const args = { _tournament_id: t.id, _reason: reason || null };
    if (guarded) args._expected_matches = expectedMatches;
    const { data, error } = await supabaseClient.rpc("delete_club_tournament", args);
    if (error) return { error: cloudSqlMissing(error, guarded ? "supabase/027_guard_tournament_delete.sql" : "supabase/026_recently_deleted.sql") || error.message };
    // 'not_found': already gone (a retry, or another admin): tidy up here all the same.
    if (data && Array.isArray(data.matchIds)) matchIds = data.matchIds;
  }
  outbox = dropTournamentOps(outbox, t.id, uid); saveOutbox();
  dropDeletedMatchesHere(clubId, matchIds);
  const cache = cacheFor();
  if (cache){
    delete cache.tournaments[t.id];
    const c = cache.clubs[clubId];
    if (c && c.tournaments) c.tournaments = c.tournaments.filter(x => x.id !== t.id);
    saveCloudCache();
  }
  if (ui.club && ui.club.id === clubId) ui.club.tournaments = ui.club.tournaments.filter(x => x.id !== t.id);
  return { ok: true };
}

async function fetchClubTournamentDetail(tournamentId){
  const cache = cacheFor();
  let server;   // undefined = couldn't ask; null = asked, not there (yet)
  if (supabaseClient && session && !session.offline && isOnline()){
    try {
      const teamsQuery = cols => supabaseClient.from("tournament_teams").select(cols).eq("tournament_id", tournamentId).order("created_at");
      let [{ data: tournament, error: tErr }, { data: matches }, { data: teams, error: teamsError }] = await Promise.all([
        supabaseClient.from("tournaments").select("id, name, organizer_club_id, tournament_preset").eq("id", tournamentId).maybeSingle(),
        supabaseClient.from("matches").select("id, data, played_at").eq("tournament_id", tournamentId).order("played_at", { ascending: false }),
        teamsQuery("id, name, players, visiting")
      ]);
      // visiting_unavailable: 018 hasn't been run -- every team reads as a
      // club side, and the builder says a visiting team needs 018.
      const visitingUnavailable = visitingColumnMissing(teamsError);
      if (visitingUnavailable) ({ data: teams, error: teamsError } = await teamsQuery("id, name, players"));
      if (!isNetworkError(tErr, isOnline())){
        // teams_unavailable: 012 hasn't been run -- the dashboard says so instead
        // of breaking, and match setup falls back to typed team names.
        server = tournament ? { ...tournament, matches: matches || [], teams: teamsError ? [] : (teams || []), teams_unavailable: !!teamsError, visiting_unavailable: visitingUnavailable } : null;
      }
    } catch (_){ server = undefined; }
  }
  if (server && cache){ cache.tournaments[tournamentId] = server; saveCloudCache(); }
  const base = server !== undefined ? server : (cache && cache.tournaments[tournamentId]) || null;
  ui.clubTournament = overlayTournamentData(base, myOps(), Object.values(state.matchHistory), tournamentId);
  if (ui.clubTournament) ui.clubTournament.fromCache = server === undefined;
}

/* A club tournament's public page (#/t/<id>, the dashboard's "Share link"):
   what anyone with the link sees, signed in or not. It reads only what the
   database already gives everyone -- the tournament row with its club's name
   and its matches (public read, 002/003) -- plus the club's MVP points preset
   through supabase/017 (club_presets itself is members-only). Team lists stay
   members-only (012). Straight from the server, never the read cache or this
   device's outbox: it shows what the people the link was sent to see.
   Returns { id, name, clubId, clubName, preset, matches, points, loadedAt },
   or { id, missing: true } / { id, error }. */
async function fetchPublicTournament(id){
  if (!supabaseClient) return { id, error: "Shared tournaments need the cloud, which isn't set up on this copy of the app." };
  if (!isOnline()) return { id, error: "You're offline. Connect to the internet to see this tournament." };
  const unreachable = { id, error: "Couldn't reach the server. Check your connection and try again." };
  try {
    const [tRes, mRes, pRes] = await Promise.all([
      supabaseClient.from("tournaments").select("id, name, organizer_club_id, tournament_preset, clubs(name)").eq("id", id).maybeSingle(),
      supabaseClient.from("matches").select("id, data, played_at").eq("tournament_id", id).order("played_at", { ascending: false }),
      supabaseClient.rpc("tournament_points_preset", { _tournament_id: id })
    ]);
    if ([tRes, mRes].some(r => isNetworkError(r.error, isOnline()))) return unreachable;
    // A malformed id is a database error, not a network one: not found either way.
    const t = tRes.data;
    if (!t) return { id, missing: true };
    return {
      id, name: t.name, clubId: t.organizer_club_id, clubName: (t.clubs && t.clubs.name) || "",
      preset: t.tournament_preset || {},
      matches: mRes.data || [],
      // 017 not run: no MVP table, rather than points the club doesn't use.
      // No points preset of its own: the built-in default, as for members.
      points: pRes.error ? null : (pRes.data || DEFAULT_POINTS_PRESETS[0]),
      loadedAt: Date.now()
    };
  } catch (_){ return unreachable; }
}

/* Tournament teams (supabase/012): a name + roster players, members-only.
   `players` is [{ id, name }] -- the name is a snapshot, see the SQL.
   `visiting` (018) marks a visiting team: its own players are guests. */
async function saveTournamentTeam(tournament, team){
  const res = await submitCloudOp("team.save", {
    id: team.id || newUuid(), isNew: !team.id, tournamentId: tournament.id, clubId: tournament.organizer_club_id,
    name: team.name, players: team.players, visiting: !!team.visiting
  });
  return res.error ? { error: res.error } : { ok: true, queued: !!res.queued };
}
async function deleteTournamentTeam(tournamentId, teamId){
  const team = ui.clubTournament && ui.clubTournament.teams.find(t => t.id === teamId);
  const res = await submitCloudOp("team.delete", { id: teamId, tournamentId, name: team ? team.name : "" });
  return res.error ? { error: res.error } : { ok: true, queued: !!res.queued };
}
const VISITING_NEEDS_018 = "Visiting teams need 018_visiting_teams.sql — run it in the Supabase SQL editor.";
/* 018's column isn't there: 42703 from a select, PGRST204 from a write. */
function visitingColumnMissing(error){
  return !!error && (error.code === "42703" || error.code === "PGRST204") && /visiting/.test(error.message || "");
}
function cloudTableMissing(error, file){
  return error && (error.code === "42P01" || error.code === "PGRST205")
    ? `Cloud database is missing ${file} — run it in the Supabase SQL editor.` : null;
}

/* Club presets live in the cloud (club_presets, members-only via RLS) --
   the club's own, separate from the on-device guest presets. */
async function saveClubPreset(clubId, kind, preset){
  const { id, pending, ...body } = preset;
  const res = await submitCloudOp("preset.save", { id: id || newUuid(), isNew: !id, clubId, kind, preset: body });
  return res.error ? { error: res.error } : { ok: true, queued: !!res.queued };
}
/* Marks one of the club's points presets as the one in use (`inUse` in its
   jsonb) and clears the flag on any other -- set first, so a failure part
   way leaves the new one counting (the first flagged wins). */
async function useClubPointsPreset(clubId, id){
  const list = clubPresetList("points", clubId);
  const order = [...list.filter(p => p.id === id), ...list.filter(p => p.id !== id)];
  for (const p of order){
    const want = p.id === id;
    if (!!p.inUse === want) continue;
    const res = await saveClubPreset(clubId, "points", Object.assign({}, p, { inUse: want }));
    if (res.error) return res;
  }
  return { ok: true };
}
async function deleteClubPreset(clubId, id){
  const pr = ["match", "tournament", "points"].map(k => clubPresetList(k, clubId)).flat().find(p => p.id === id);
  const res = await submitCloudOp("preset.delete", { id, clubId, name: pr ? pr.name : "" });
  return res.error ? { error: res.error } : { ok: true, queued: !!res.queued };
}

/* One server-side step (supabase/009, superseding 005): find the player in
   the global players table by name (or a merge alias), create them there if
   they're not (so they show up in Premier too, with this club recorded as
   the one that added them), then add the roster row. Returns
   { id, created }. Only when `created` is true does this club get to edit the
   profile -- an already-existing player just joins the roster, and can only
   be edited by the club that first added them (until claimed) or by
   themselves. Done as an RPC because the base players table isn't readable
   by ordinary users. */
function cloudSqlMissing(error, file){
  return error && (error.code === "PGRST202" || error.code === "42883")
    ? `Cloud database is missing ${file} — run it in the Supabase SQL editor.` : null;
}
async function addPlayerToClub(clubId, name, extras){
  const trimmed = (name || "").trim();
  if (!trimmed) return;
  const phone = extras && extras.phone, nic = extras && extras.nic;
  // Contact number and NIC are personal data: they're only ever sent
  // straight to the database, never kept in the on-device queue.
  if ((phone || nic) && (session && session.offline || !isOnline() || pendingCount() > 0)){
    return { error: "Contact number and NIC need an internet connection. Clear them to add the player offline, and fill them in later from the profile." };
  }
  const tempId = TEMP_ID_PREFIX + newUuid();
  const someoneNew = !!(extras && extras.someoneNew);
  const args = { clubId, name: trimmed, tempId, details: extras && extras.details ? extras.details : null };
  if (someoneNew) args.someoneNew = true;   // a different person with a name that's taken (supabase/025)
  if (phone || nic) Object.assign(args, { phone: phone || "", nic: nic || "" });
  const res = await submitCloudOp("roster.add", args);
  if (res.error) return { error: res.error };
  if (res.queued){
    // Already queued for this name? Reuse that op's temp id (never for someone new: that's another person).
    const prev = someoneNew ? null : outbox.find(o => o.kind === "roster.add" && !o.failed && !o.args.someoneNew && o.args.clubId === clubId && o.args.name.toLowerCase() === trimmed.toLowerCase());
    return { ok: true, queued: true, id: prev ? prev.args.tempId : tempId };
  }
  if (res.partial) return { error: res.partial, id: res.id, created: res.created };
  return { ok: true, id: res.id, created: res.created };
}
function playerHasDetails(d){
  return !!(d.batting_hand || d.bowling_arm || d.bowling_type || d.is_keeper || d.city || d.photo || d.nickname || parseJerseyNo(d.jersey_no) != null);
}

/* Players already on the platform whose name contains `query` -- public
   columns only (players_public; never phone/NIC). Used by the add-player
   sheet to offer "add the existing player" instead of creating a new one. */
async function searchPlatformPlayers(query){
  if (needsInternet()) return [];
  const pattern = `%${escapeLike(query.trim())}%`;
  const full = await supabaseClient.from("players_public").select(`id, name, city, photo, ${PLAYER_KIT_COLS}`).ilike("name", pattern).order("name").limit(8);
  if (!full.error) return full.data || [];
  const { data } = await supabaseClient.from("players_public").select("id, name").ilike("name", pattern).order("name").limit(8);
  return data || [];
}
/* Add one specific existing player (by id -- names aren't unique) to the
   roster. A plain insert: 002's "members manage" policy allows it, and it
   never creates a player or grants edit rights (origin_club_id is untouched). */
async function addExistingPlayerToClub(clubId, playerId, name){
  const res = await submitCloudOp("roster.addExisting", { clubId, playerId, name: name || "" });
  return res.error ? { error: res.error } : { ok: true, queued: !!res.queued };
}

/* Take a player off this club's roster (club_rosters delete; any club member
   may, per 002's "members remove" policy -- every member is an owner/admin).
   The global player, their profile and every past match (which store names)
   are untouched, so stats stay and they can be re-added later. RLS turns a
   non-member's delete into "0 rows", not an error, hence the row check. */
async function removePlayerFromClub(clubId, playerId){
  const p = ui.club && ui.club.roster.find(x => x.id === playerId);
  // A player added offline and never synced: just drop the queued add.
  if (String(playerId).startsWith(TEMP_ID_PREFIX)){
    outbox = outbox.filter(o => !(o.kind === "roster.add" && o.args.tempId === playerId)); saveOutbox();
    return { ok: true };
  }
  const res = await submitCloudOp("roster.remove", { clubId, playerId, name: p ? p.name : "", mustExist: true });
  return res.error ? { error: res.error } : { ok: true, queued: !!res.queued };
}

/* --- player profiles (supabase/007_player_profiles.sql). Name and stats are
   public; the database only returns contact number / NIC to the player,
   admins, and members of a club that has them on its roster (everyone else
   gets nulls and can_see_contact = false). Signed-out visitors (Premier is
   browsable without an account) just get the public row. --- */
function profileSqlMissing(error){
  return cloudSqlMissing(error, "supabase/007_player_profiles.sql") || (error && error.message) || "Something went wrong";
}
/* Public details (batting/bowling/keeper/city/photo) come from players_public;
   they only exist once supabase/008 has been run, so a failed select there
   just means "details unavailable", not a failed profile. */
const PLAYER_DETAIL_COLS = "batting_hand, bowling_arm, bowling_type, is_keeper, city, photo";
const PLAYER_KIT_COLS = "nickname, jersey_no";   // supabase/010
async function fetchPlayerDetails(playerId){
  // Try with 010's columns first; without 010 that select fails, so fall
  // back to 008's and flag nickname/jersey as unavailable.
  const full = await supabaseClient.from("players_public").select(`${PLAYER_DETAIL_COLS}, ${PLAYER_KIT_COLS}`).eq("id", playerId).single();
  if (!full.error && full.data) return Object.assign({ details_unavailable: false, kit_unavailable: false }, full.data);
  const { data, error } = await supabaseClient.from("players_public").select(PLAYER_DETAIL_COLS).eq("id", playerId).single();
  return error || !data ? { details_unavailable: true, kit_unavailable: true } : Object.assign({ details_unavailable: false, kit_unavailable: true }, data);
}
/* Same 010 fallback for the roster list, so it still loads before 010 is run. */
async function fetchRosterRows(clubId){
  const full = await supabaseClient.from("club_rosters").select(`player_id, players_public(id, name, ${PLAYER_KIT_COLS})`).eq("club_id", clubId);
  return full.error ? supabaseClient.from("club_rosters").select("player_id, players_public(id, name)").eq("club_id", clubId) : full;
}
async function fetchPlayerProfile(playerId){
  if (!supabaseClient) return { error: "Cloud isn't configured on this deployment." };
  const offline = needsInternet(); if (offline) return { error: "You're offline. Player profiles need an internet connection." };
  if (!session){
    const { data } = await supabaseClient.from("players_public").select("id, name, claimed_by").eq("id", playerId).single();
    if (!data) return { error: "Player not found." };
    return { data: Object.assign({}, data, { phone: null, nic: null, can_see_contact: false }, await fetchPlayerDetails(playerId)) };
  }
  const { data, error } = await supabaseClient.rpc("get_player_profile", { _player_id: playerId });
  if (error) return { error: profileSqlMissing(error) };
  if (!data || !data[0]) return { error: "Player not found." };
  return { data: Object.assign({}, data[0], await fetchPlayerDetails(playerId)) };
}

/* Club matches for a Premier-opened profile: matches are publicly readable,
   but there is no way to ask "which clubs does this player belong to" (club
   rosters are members-only), so the club side of the stats comes from the
   clubs the *viewer* belongs to -- cloud matches merged by id with the
   local archive of those clubs' matches. */
async function fetchViewerClubMatches(){
  if (!supabaseClient || !session) return [];
  if (!ui.myClubs) await fetchMyClubs();
  const ids = (ui.myClubs || []).map(c => c.id);
  if (!ids.length) return [];
  const { data } = await supabaseClient.from("matches").select("id, data").eq("level", "local").in("club_id", ids);
  const byId = new Map();
  Object.values(state.matchHistory).filter(m => m.clubId && ids.includes(m.clubId)).forEach(m => byId.set(m.id, m));
  (data || []).forEach(r => { if (r.data) byId.set(r.data.id || r.id, r.data); });
  return [...byId.values()];
}
/* Every match a player played in, from every club and Premier
   (supabase/019's player_matches: public match data searched by their name
   and aliases). Works signed out too. `{ unavailable: true }` when 019 isn't
   run, so the profile falls back to fetchViewerClubMatches. Rows are
   { id, club_id, club_name, level, match_type, data }. */
async function fetchPlayerMatches(playerId){
  if (!supabaseClient) return { rows: [] };
  const offline = needsInternet(); if (offline) return offline;
  const { data, error } = await supabaseClient.rpc("player_matches", { _player_id: playerId });
  if (error) return cloudSqlMissing(error, "supabase/019_player_matches.sql") ? { unavailable: true } : { error: error.message };
  return { rows: (data || []).filter(r => r && r.data && Array.isArray(r.data.innings)) };
}
async function updatePlayerDetails(playerId, d){
  const offline = needsInternet(); if (offline) return offline;
  const { error } = await supabaseClient.rpc("update_player_details", {
    _player_id: playerId, _batting_hand: d.batting_hand || "", _bowling_arm: d.bowling_arm || "", _bowling_type: d.bowling_type || "",
    _is_keeper: !!d.is_keeper, _city: d.city || "", _photo: d.photo || ""
  });
  if (error) return { error: error.code === "PGRST202" || error.code === "42883"
    ? "Cloud database is missing supabase/008_player_details.sql — run it in the Supabase SQL editor." : error.message };
  // Nickname + jersey no are a separate RPC (supabase/010). Without 010 a
  // blank nickname/jersey is fine -- only complain if one was actually typed.
  const nickname = (d.nickname || "").trim(), jersey = parseJerseyNo(d.jersey_no);
  const kit = await supabaseClient.rpc("update_player_nickname_jersey", { _player_id: playerId, _nickname: nickname, _jersey_no: jersey });
  if (!kit.error) return { ok: true };
  const missing = cloudSqlMissing(kit.error, "supabase/010_player_nickname_jersey.sql");
  if (missing && !nickname && jersey == null) return { ok: true };
  return { error: missing || kit.error.message };
}
/* Rename (supabase/013): same manage rule as the other profile edits. The
   old name becomes an alias, so past matches -- stored by name -- still
   count on the profile and a typed old name still finds this player. */
async function renamePlayer(playerId, name){
  const offline = needsInternet(); if (offline) return offline;
  const { data, error } = await supabaseClient.rpc("rename_player", { _player_id: playerId, _name: name });
  if (error){
    const missing = cloudSqlMissing(error, "supabase/013_rename_player.sql");
    const msg = missing || error.message || "Couldn't rename.";
    return { error: msg.charAt(0).toUpperCase() + msg.slice(1) + (missing || /[.!?]$/.test(msg) ? "" : ".") };
  }
  return { ok: true, name: data || name };
}
async function updatePlayerProfile(playerId, phone, nic){
  const offline = needsInternet(); if (offline) return offline;
  const { error } = await supabaseClient.rpc("update_player_profile", { _player_id: playerId, _phone: phone || "", _nic: nic || "" });
  return error ? { error: profileSqlMissing(error) } : { ok: true };
}

/* Global-only sibling of addPlayerToClub (supabase/006): for a friendly's
   visitors, who aren't on the home club's roster. The club is passed so a
   brand-new visitor is attributed to the club that first recorded them (and
   that club can edit the profile until the player claims it). */
/* A friendly's visitor on the platform (ensure_global_player). Returns
   { ok, id }: their platform id, or a temp id while it's queued offline
   (remapTempId swaps it once the add syncs), or no id from an older server. */
/* "Is this him?" (supabase/025): everyone on the platform a name could be --
   that name or a former one -- with public details, the club that first
   added them, and (for a member of `clubId`) whether they're on its roster.
   null when it can't be asked: offline, signed out of the cloud, or 025 not
   run yet -- the add then reuses an existing player of that name, as before. */
async function findPlayersNamed(name, clubId){
  const trimmed = (name || "").trim();
  if (!trimmed || !supabaseClient || needsInternet()) return null;
  try {
    const { data, error } = await supabaseClient.rpc("find_players_named", { _name: trimmed, _club_id: clubId || null });
    return error ? null : (data || []);
  } catch (_){ return null; }
}
async function addGlobalPlayer(name, clubId, opts){
  const trimmed = (name || "").trim();
  if (!trimmed) return;
  const tempId = TEMP_ID_PREFIX + newUuid();
  const someoneNew = !!(opts && opts.someoneNew);
  const res = await submitCloudOp("global.add", Object.assign({ name: trimmed, clubId: clubId || null, tempId }, someoneNew ? { someoneNew: true } : {}));
  if (res.error) return { error: res.error };
  if (res.queued){
    const prev = someoneNew ? null : outbox.find(o => o.kind === "global.add" && !o.failed && !o.args.someoneNew && (o.args.clubId || null) === (clubId || null) && o.args.name.toLowerCase() === trimmed.toLowerCase());
    return { ok: true, queued: true, id: prev && prev.args.tempId ? prev.args.tempId : tempId };
  }
  return { ok: true, id: res.id || null };
}

/* The few cloud actions that can't work offline (they need the server to
   look something up or check a rule there and then). */
function needsInternet(){
  return !isOnline() || (session && session.offline) ? { error: "You're offline. This needs an internet connection — try again when you're back online." } : null;
}
async function inviteClubAdmin(clubId, email){
  const offline = needsInternet(); if (offline) return offline;
  const { data, error } = await supabaseClient.rpc("invite_club_admin", { _club_id: clubId, _email: email });
  if (error) return { error: error.message };
  return { result: data }; // "ok" | "already_member" | "invited" | "already_invited" (014) | "not_found" (before 014)
}
/* Cancels a pending invite (014). Online-only like inviting itself. */
async function cancelClubInvite(inviteId){
  const offline = needsInternet(); if (offline) return offline;
  const { error } = await supabaseClient.from("club_invites").delete().eq("id", inviteId);
  return error ? { error: error.message } : { ok: true };
}

/* --- Auth emails and the built-in mailer's rate limit.
   Supabase's default mailer sends only a few emails an hour for the whole
   project, so a sign-up (or a "resend confirmation") can come back 429.
   Instead of showing that raw error, the request waits in `authMail` and is
   retried on its own, with growing gaps (authMailDelay), until it goes
   through. A queued sign-up has to keep the password to retry, so this is
   memory only -- never written to storage; closing the tab drops it, and
   the card says so. A top-level `let` like `session`, not a `ui` field,
   because `ui` is reset wholesale at times. One job at a time: it's the
   one person on the sign-up/sign-in screen. */
let authMail = null;      // { kind: "signup"|"resend", email, displayName, password, status, attempts, nextAt, error, sent, cooldownUntil }
/* What happened when the app was opened from an auth email (finishAuthReturn):
   { view, icon, title, text }, shown on that view until dismissed, a sign-in
   or a sign-out. Memory only, like authMail. */
let authNotice = null;
let authMailTimer = null;
const AUTH_MAIL_MAX_TRIES = 12; // about 1h40m of retrying with authMailDelay

/* Supabase sends at most one email per address a minute ("For security
   purposes, you can only request this after 42 seconds."). That's not the
   hourly limit: it's the seconds to wait, or null for any other error. */
function authRetryAfter(err){
  const m = err && /after (\d+) seconds?/i.exec(String(err.message || ""));
  return m ? Number(m[1]) : null;
}
/* How long Resend stays off after an email went out: longer each time, so a
   scorer tapping it again and again can't use up the hourly email limit.
   `sent` = emails sent for this address so far (sign-up included). */
const AUTH_RESEND_WAIT = [60, 120, 300]; // seconds
function authResendWait(sent){
  return AUTH_RESEND_WAIT[Math.max(0, Math.min(sent, AUTH_RESEND_WAIT.length) - 1)] * 1000;
}
/* Seconds before Resend can be tapped again (0 = now). */
function authCooldownLeft(job, now){
  return job && job.cooldownUntil ? Math.max(0, Math.ceil((job.cooldownUntil - (now || Date.now())) / 1000)) : 0;
}
function authCooldownLabel(secs){
  return `Resend in ${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}`;
}
/* Counts the Resend button down in the DOM (no render(), so typing in the
   sign-in form isn't disturbed), and turns it back on at zero. */
let authCooldownTimer = null;
function tickAuthCooldown(){
  const btns = document.querySelectorAll("[data-auth-cooldown]");
  let running = false;
  btns.forEach(b => {
    const left = authCooldownLeft(authMail);
    if (left > 0){ b.disabled = true; b.textContent = authCooldownLabel(left); running = true; }
    else { b.disabled = false; b.textContent = b.dataset.label; b.removeAttribute("data-auth-cooldown"); }
  });
  if (!running){ clearInterval(authCooldownTimer); authCooldownTimer = null; }
}
function startAuthCooldownTick(){
  if (!authCooldownTimer) authCooldownTimer = setInterval(tickAuthCooldown, 1000);
}
function isAuthRateLimit(err){
  if (!err) return false;
  return err.status === 429 || /rate.?limit|too many requests|only request this after/i.test(String(err.code || "") + " " + String(err.message || ""));
}
function isEmailNotConfirmed(err){
  return !!err && (err.code === "email_not_confirmed" || /email not confirmed/i.test(String(err.message || "")));
}
/* Wait before the next try, after `attempts` failed ones: 1m, 2m, 5m, then every 10m. */
function authMailDelay(attempts){
  return [1, 2, 5, 10][Math.max(0, Math.min(attempts, 4) - 1)] * 60000;
}
function queueAuthMail(job, waitMs){
  authMail = Object.assign({ attempts: 0, error: null, nextAt: 0, sent: 0, cooldownUntil: 0 }, job);
  if (authMail.status === "sent"){ authMail.sent = Math.max(1, authMail.sent); authMail.cooldownUntil = Date.now() + authResendWait(authMail.sent); }
  if (authMail.status === "waiting") authMailBackoff(authMail, waitMs);
}
/* waitMs: the server said how long (authRetryAfter); otherwise authMailDelay. */
function authMailBackoff(job, waitMs){
  job.attempts++;
  if (job.attempts >= AUTH_MAIL_MAX_TRIES){
    job.status = "failed"; job.password = null;
    job.error = "Still couldn't send the email after an hour and a half of trying. Please try again later.";
    return;
  }
  job.status = "waiting";
  job.nextAt = Date.now() + (waitMs || authMailDelay(job.attempts));
  job.shortWait = !!waitMs;
  clearTimeout(authMailTimer);
  authMailTimer = setTimeout(sendAuthMail, job.nextAt - Date.now());
}
function cancelAuthMail(){
  clearTimeout(authMailTimer);
  clearInterval(authCooldownTimer); authCooldownTimer = null;
  authMail = null;
}
/* Where an auth email's link brings the user back: this page, without the
   hash route. Without it Supabase falls back to the Referer header, which
   browsers cut down to the origin, so a project page like
   https://<user>.github.io/cricket-lk/ came back as https://<user>.github.io/.
   The address has to match Authentication → URL Configuration → Redirect
   URLs (e.g. https://<user>.github.io/cricket-lk/**), or Supabase uses the
   Site URL instead. */
function authRedirectUrl(){
  return location.origin + location.pathname;
}
/* Sends (or re-sends) the queued job now. A sign-up that comes back with a
   session (email confirmation turned off) signs straight in. */
async function sendAuthMail(){
  const job = authMail;
  if (!job || !supabaseClient || job.status === "sending") return;
  // Resend is off for a while after each email (authResendWait).
  if ((job.status === "sent" || job.status === "unconfirmed") && authCooldownLeft(job) > 0) return;
  clearTimeout(authMailTimer);
  const before = job.status;
  job.status = "sending"; job.error = null;
  render();
  let res;
  try {
    res = job.kind === "signup"
      ? await supabaseClient.auth.signUp({ email: job.email, password: job.password, options: { data: { display_name: job.displayName }, emailRedirectTo: authRedirectUrl() } })
      : await supabaseClient.auth.resend({ type: "signup", email: job.email, options: { emailRedirectTo: authRedirectUrl() } });
  } catch (err){ res = { error: err }; }
  if (authMail !== job) return; // cancelled or replaced meanwhile
  const error = res && res.error;
  if (!error){
    // From here on "Resend email" only needs the address.
    job.status = "sent"; job.kind = "resend"; job.password = null; job.displayName = null; job.attempts = 0;
    job.sent = (job.sent || 0) + 1; job.cooldownUntil = Date.now() + authResendWait(job.sent);
    const newSession = res.data && res.data.session;
    if (newSession){ authMail = null; completeSignIn(newSession); return; }
    if (state.view === "signUp"){ state.view = "signIn"; save(); }
  } else if (authRetryAfter(error) != null && job.kind === "resend"){
    // Too soon after the last email to this address: nothing was sent, so
    // Resend just counts down the seconds the server asked for.
    job.status = before === "unconfirmed" ? "unconfirmed" : "sent";
    job.cooldownUntil = Date.now() + Math.max(1, authRetryAfter(error)) * 1000;
  } else if (isAuthRateLimit(error) || isNetworkError(error, isOnline())){
    const secs = authRetryAfter(error);
    authMailBackoff(job, secs != null ? Math.max(1, secs) * 1000 : 0);
  } else {
    job.status = "failed"; job.password = null; job.error = friendlyError(error.message);
  }
  render();
}

async function syncMatchToCloud(match, archived){
  if (!supabaseClient || !session || !match.clubId) return;
  await submitCloudOp("match", {
    id: archived.id, clubId: match.clubId, matchType: match.matchType || "practice",
    opponentName: match.opponentName || null, tournamentId: match.tournamentId || null,
    // squads are the saved tournament teams (members-only, supabase/012);
    // matches are publicly readable, so they stay on this device.
    data: Object.assign({}, archived, { squads: undefined }),
    playedAt: new Date(archived.completedAt).toISOString()
  });
}

/* --- player photos for the stats screens (the podium, a player's sheet) ---
   players_public.photo (supabase/008, public), fetched by id for the few
   players on screen and kept in memory only: a photo is up to 80 KB, too big
   for the read cache in localStorage. "" = no photo (or 008 not run). A
   background load: it never spins the button that was just tapped, and it
   re-renders only when a photo came back. Offline, initials show instead. */
const playerPhotos = {};
const playerPhotosLoading = new Set();
function isPlayerUuid(id){ return typeof id === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id); }
function playerPhotoFor(id){ return isPlayerUuid(id) ? safePhoto(playerPhotos[id]) : ""; }
function wantPlayerPhotos(ids){
  if (!supabaseClient || needsInternet()) return;
  const need = [...new Set(ids || [])].filter(id => isPlayerUuid(id) && !(id in playerPhotos) && !playerPhotosLoading.has(id));
  if (!need.length) return;
  need.forEach(id => playerPhotosLoading.add(id));
  if (activity.trigger && !activity.trigger.owned) activity.trigger = null;
  supabaseClient.from("players_public").select("id, photo").in("id", need).then(({ data, error }) => {
    need.forEach(id => playerPhotosLoading.delete(id));
    if (error && isNetworkError(error, isOnline())) return;   // tried again on a later render
    need.forEach(id => { playerPhotos[id] = ""; });
    (data || []).forEach(r => { playerPhotos[r.id] = safePhoto(r.photo); });
    if ((data || []).some(r => playerPhotos[r.id])) render();
  }, () => need.forEach(id => playerPhotosLoading.delete(id)));
}

/* --- Premier: a cross-club, public players/stats/(eventually teams)
   browse screen, and player claiming ("this is me"). Claiming works
   today even though Premier tournaments (organizing, multi-club) don't
   exist yet -- players are already global (Milestone 2), so there's a
   real identity to claim regardless. Approval is admin-only, enforced
   server-side by the approve_claim/reject_claim RPCs (see
   supabase/004_premier_claims.sql), never by the isAdmin flag alone. */
/* The whole public player list, a page at a time: one select stops at the
   server's row limit (1,000 on Supabase by default), which used to leave
   every player past it off Premier → Players. The first page asks for the
   total; later pages follow until it's reached (or a page comes back empty,
   so a smaller server limit can't loop). Nickname / jersey no come along
   for the search box, without them before 010. Each player gets its
   `searchKey` (nameSearchKey) once here, not on every keystroke. */
const PLAYER_PAGE = 1000;
async function fetchAllPublicPlayers(){
  const page = (cols, from, count) => supabaseClient.from("players_public")
    .select(cols, count ? { count: "exact" } : undefined).order("name").order("id").range(from, from + PLAYER_PAGE - 1);
  let cols = "id, name, claimed_by, nickname, jersey_no";
  let first = await page(cols, 0, true);
  if (first.error){ cols = "id, name, claimed_by"; first = await page(cols, 0, true); }
  if (first.error) return [];
  const all = [...(first.data || [])];
  const total = first.count == null ? Infinity : first.count;
  let last = first.data || [];
  while (last.length && all.length < total){
    const next = await page(cols, all.length, false);
    if (next.error) break;
    last = next.data || [];
    all.push(...last);
  }
  return all.map(p => Object.assign(p, { searchKey: nameSearchKey(p.name, p.nickname, p.jersey_no != null ? `#${p.jersey_no}` : "") }));
}
async function fetchPremierData(){
  if (!supabaseClient){ ui.premier = { players: [], premierMatches: [], pendingClaims: [], pendingMerges: [] }; return; }
  const [players, { data: premierMatches }, pendingClaims, pendingMerges] = await Promise.all([
    fetchAllPublicPlayers(),
    supabaseClient.from("matches").select("id, data").eq("level", "premier"),
    isAdmin
      ? supabaseClient.from("claim_requests").select("id, player_id, requested_by, claimed_phone, note, created_at").eq("status", "pending")
      : Promise.resolve({ data: [] }),
    // Errors (e.g. supabase/009 not run yet) just mean "no merge requests".
    isAdmin
      ? supabaseClient.from("merge_requests").select("id, from_player_id, into_player_id, requested_by, note, created_at").eq("status", "pending")
      : Promise.resolve({ data: [] })
  ]);
  ui.premier = {
    players: players || [],
    premierMatches: premierMatches || [],
    pendingClaims: (pendingClaims && pendingClaims.data) || [],
    pendingMerges: (pendingMerges && pendingMerges.data) || []
  };
}

/* Who the signed-in viewer already is: the one profile they've claimed (at
   most one -- enforced by a unique index), and any request of theirs still
   waiting for admin approval. Drives whether a profile offers "This is me"
   (no claim yet), "Request merge" (already have one) or neither. */
async function fetchMyPlayerIdentity(){
  if (!supabaseClient || !session){ ui.identity = null; return; }
  const uid = session.user.id;
  const [mine, claim, merges] = await Promise.all([
    supabaseClient.from("players").select("id, name").eq("claimed_by", uid).limit(1),
    supabaseClient.from("claim_requests").select("id, player_id").eq("requested_by", uid).eq("status", "pending").limit(1),
    supabaseClient.from("merge_requests").select("id, from_player_id").eq("requested_by", uid).eq("status", "pending")
  ]);
  const pendingClaim = (claim.data && claim.data[0]) || null;
  const myPlayer = (mine.data && mine.data[0]) || null;
  const pendingMerges = merges.data || [];
  // Account names the profile a claim or merge is waiting on, and the names
  // already merged into the claimed profile (its aliases).
  const ids = [pendingClaim && pendingClaim.player_id, ...pendingMerges.map(m => m.from_player_id)].filter(Boolean);
  const [names, aliases] = await Promise.all([
    ids.length ? supabaseClient.from("players_public").select("id, name").in("id", ids) : { data: [] },
    myPlayer ? fetchPlayerAliases(myPlayer.id) : []
  ]);
  const nameOf = id => ((names.data || []).find(p => p.id === id) || {}).name || "";
  if (pendingClaim) pendingClaim.name = nameOf(pendingClaim.player_id);
  pendingMerges.forEach(m => { m.name = nameOf(m.from_player_id); });
  if (myPlayer) myPlayer.aliases = aliases;
  ui.identity = { myPlayer, pendingClaim, pendingMerges };
  // Kept for offline: a player's "Your stats" on a cached tournament (myPlayerSelf).
  const cache = !mine.error && cacheFor();
  if (cache){ cache.myPlayer = myPlayer ? { id: myPlayer.id, name: myPlayer.name, aliases } : null; saveCloudCache(); }
}

async function fetchPlayerAliases(playerId){
  const { data, error } = await supabaseClient.from("player_aliases").select("alias").eq("player_id", playerId);
  return error || !data ? [] : data.map(r => r.alias);
}

const CLAIM_SQL_MISSING = "supabase/009_ownership_claims_merges.sql";
async function ownershipRpc(fn, args){
  const offline = needsInternet(); if (offline) return offline;
  const { error } = await supabaseClient.rpc(fn, args);
  return error ? { error: cloudSqlMissing(error, CLAIM_SQL_MISSING) || error.message } : { ok: true };
}
const requestClaim = (playerId, phone, note) => ownershipRpc("request_claim", { _player_id: playerId, _phone: phone || null, _note: note || null });
const requestMerge = (fromPlayerId, note) => ownershipRpc("request_merge", { _from_player_id: fromPlayerId, _note: note || null });
const approveClaimRequest = requestId => ownershipRpc("approve_claim", { _request_id: requestId });
const rejectClaimRequest = requestId => ownershipRpc("reject_claim", { _request_id: requestId });
const approveMergeRequest = requestId => ownershipRpc("approve_merge", { _request_id: requestId });
const rejectMergeRequest = requestId => ownershipRpc("reject_merge", { _request_id: requestId });
// The player's own: unclaim their profile, or withdraw a request still waiting (023).
const UNCLAIM_SQL_MISSING = "supabase/023_unclaim_profile.sql";
async function unclaimRpc(fn, args){
  const offline = needsInternet(); if (offline) return offline;
  const { error } = await supabaseClient.rpc(fn, args);
  return error ? { error: cloudSqlMissing(error, UNCLAIM_SQL_MISSING) || error.message } : { ok: true };
}
const releaseMyClaim = removeContact => unclaimRpc("release_my_claim", { _remove_contact: !!removeContact });
const withdrawMyRequest = (kind, requestId) => unclaimRpc("withdraw_my_request", { _kind: kind, _request_id: requestId });
