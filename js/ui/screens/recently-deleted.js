/* --- Deleting club matches & tournaments, and Recently deleted
   (supabase/026) ---
   A club admin deletes a club match from its scorecard sheet, or a club
   tournament (with its teams and matches) from its Overview. Both ask in the
   shared confirmation sheet: what goes, where it can be restored, an
   optional reason, and "delete" typed before the button works. The item then
   waits in the club's Recently deleted (the Admins screen) for TRASH_DAYS,
   where any admin of the club can restore it; after that the server purges
   it. The cloud calls are in cloud.js (deleteClubMatch, deleteClubTournament,
   restoreClubTrash); the server checks the admin role again. */

/* The boxes every delete asks for. */
function deleteConfirmFields(){
  return [
    { name: "reason", label: `Why? <span class="muted">(optional, the other admins see it)</span>`, placeholder: "e.g. scored twice", maxLength: 200 },
    { name: "confirm", label: `Type <b>delete</b> to confirm`, placeholder: "delete", mustBe: "delete" }
  ];
}
/* A tournament with matches is guarded harder (supabase/027): a reason is
   required, and its name has to be typed, not just "delete". */
function tournamentDeleteFields(t, n){
  if (!n) return deleteConfirmFields();
  return [
    { name: "reason", label: `Why? <span class="muted">(required, the other admins see it)</span>`, placeholder: "e.g. a practice day, not a real cup", maxLength: 200, required: true },
    { name: "confirm", label: `Type the tournament's name, <b>${escapeHtml(t.name)}</b>, to confirm`, placeholder: t.name, mustBe: t.name }
  ];
}
/* The tournament's matches that are in the cloud (not one only on this
   phone): what the server counts and takes, so what the sheet lists. */
function tournamentCloudMatches(t){
  return (t.matches || []).filter(r => !r.local && r.data);
}
function tournamentMatchListHtml(rows){
  const MAX = 6, list = rows.slice(0, MAX).map(r => {
    const d = r.data, when = shortDate(d.completedAt || r.played_at);
    return `<li><b>${escapeHtml(d.teamA)} v ${escapeHtml(d.teamB)}</b>${d.result ? ` · ${escapeHtml(d.result)}` : ""}${when ? ` · ${escapeHtml(when)}` : ""}</li>`;
  });
  return `<ul class="confirm-list">${list.join("")}${rows.length > MAX ? `<li>and ${plural(rows.length - MAX, "more", "more")}</li>` : ""}</ul>`;
}
function restoreWhereHtml(all){
  return `<p>Any admin can restore ${all ? "all of it" : "it"} from <b>Admins → Recently deleted</b> for ${TRASH_DAYS} days. After that it's gone for good.</p>`;
}
function shortDate(t){
  return t ? new Date(t).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" }) : "";
}

/* May this user delete this match, from the sheet opened on `view`? An
   admin of its club (not a player who only plays for it), on the club's own
   screens: not a tournament's public page, a profile or Premier. */
function canDeleteClubMatch(m, view){
  return !!(m && m.id && m.clubId && supabaseClient && session && !m.superOverOf
    && !["publicTournament", "playerProfile"].includes(view) && !String(view || "").startsWith("premier")
    && isClubAdmin(m.clubId) && clubCanEdit(m.clubId));
}
/* The scorecard sheet's Delete match, or why it can't go yet. */
function deleteMatchButtonHtml(m, view){
  if (!canDeleteClubMatch(m, view)) return "";
  const block = matchDeleteBlock(m, myOps(), state.match);
  return `<button type="button" data-action="delete-club-match" class="ghost danger-text delete-match-btn" ${block ? "disabled" : ""}>🗑 Delete match</button>
    ${block ? `<p class="hint">${escapeHtml(block)}</p>` : ""}`;
}
function tournamentNameFor(clubId, tournamentId){
  if (!tournamentId) return "";
  if (ui.clubTournament && ui.clubTournament.id === tournamentId) return ui.clubTournament.name;
  const t = ui.club && ui.club.id === clubId && (ui.club.tournaments || []).find(x => x.id === tournamentId);
  return t ? t.name : "";
}

function askDeleteClubMatch(){
  const d = ui.matchDetail, m = d && d.match;
  if (!m || !canDeleteClubMatch(m, d.view)) return;
  const tName = tournamentNameFor(m.clubId, m.tournamentId);
  const line = [m.result, m.completedAt ? new Date(m.completedAt).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "", tName]
    .filter(Boolean).map(escapeHtml).join(" · ");
  askConfirm({
    title: "Delete this match?", icon: "🗑",
    body: `<p><b>${escapeHtml(m.teamA)} v ${escapeHtml(m.teamB)}</b>${line ? `<br>${line}` : ""}</p>
      <p>It comes off the club's matches${m.tournamentId ? ", the tournament's table" : ""} and everyone's stats, on every phone.</p>
      ${restoreWhereHtml(false)}`,
    fields: deleteConfirmFields(),
    confirmLabel: "Delete match", busyLabel: "Deleting…",
    onConfirm: (_, v) => deleteClubMatch(m, v.reason).then(res => {
      if (res.error) return res;
      ui.matchDetail = null;
      reloadClubAfterDelete(m.clubId);
    })
  });
}
/* After a delete or restore: the club (Home's lists, Stats, Recently
   deleted) and an open tournament dashboard load again. */
function reloadClubAfterDelete(clubId){
  const loads = [fetchClubDetail(clubId)];
  const t = ui.clubTournament;
  if (t && t.organizer_club_id === clubId && state.view === "clubTournamentDashboard") loads.push(fetchClubTournamentDetail(t.id));
  return Promise.all(loads).then(() => render());
}

/* The tournament dashboard's Delete tournament (askDeleteTournament, in
   club-tournaments.js, asks). An admin of the organizing club only. */
function deleteTournamentButtonHtml(t){
  if (!supabaseClient || !session || !isClubAdmin(t.organizer_club_id) || !clubCanEdit(t.organizer_club_id)) return "";
  const block = tournamentDeleteBlock(t, myOps(), state.match);
  return `<button type="button" data-action="delete-tournament" class="ghost danger-text delete-tournament-btn" ${block ? "disabled" : ""}>Delete tournament</button>
    ${block ? `<p class="hint">${escapeHtml(block)}</p>` : ""}`;
}

/* --- the Admins screen's Recently deleted --- */
function renderRecentlyDeleted(club){
  const head = `<h3 class="section-label">Recently deleted</h3>`;
  if (club.trash_unavailable) return `${head}<p class="hint">Run supabase/026_recently_deleted.sql to delete and restore matches and tournaments.</p>`;
  const now = Date.now();
  const items = (club.trash || []).filter(x => new Date(x.purgeAfter).getTime() > now);
  return `${head}
    ${items.length ? `<div class="trash-list">${items.map(x => trashRowHtml(x, now)).join("")}</div>`
      : `<p class="hint">Nothing deleted in the last ${TRASH_DAYS} days.</p>`}`;
}
/* When it goes for good: the day, or the hours left on the last day. */
function trashLeftText(purgeAfter, now){
  const ms = new Date(purgeAfter).getTime() - now;
  if (!(ms > 0)) return "Gone for good";
  if (ms < 864e5){ const h = Math.max(1, Math.ceil(ms / 36e5)); return `Gone for good in ${plural(h, "hour", "hours")}`; }
  return `Kept until ${shortDate(purgeAfter)}`;
}
function trashItemTitle(x){
  const s = x.summary || {};
  return x.kind === "tournament" ? (s.name || "Tournament") : `${s.teamA || "?"} v ${s.teamB || "?"}`;
}
function trashItemLine(x){
  const s = x.summary || {};
  return x.kind === "tournament"
    ? [plural(+s.matches || 0, "match", "matches"), s.teams ? plural(+s.teams, "team", "teams") : ""].filter(Boolean).join(" · ")
    : [s.result, s.tournamentName].filter(Boolean).join(" · ");
}
function trashRowHtml(x, now){
  const line = trashItemLine(x);
  const by = [x.deletedByName ? `Deleted by ${x.deletedByName}` : "Deleted", shortDate(x.deletedAt)].filter(Boolean).join(" · ");
  const left = new Date(x.purgeAfter).getTime() - now < 864e5;
  return `
    <div class="list-row trash-row">
      <div class="trash-text">
        <span class="trash-title">${x.kind === "tournament" ? "🏆 " : ""}${escapeHtml(trashItemTitle(x))}</span>
        ${line ? `<span class="muted">${escapeHtml(line)}</span>` : ""}
        <span class="muted">${escapeHtml(by)}</span>
        ${x.reason ? `<span class="trash-reason">“${escapeHtml(x.reason)}”</span>` : ""}
        <span class="trash-left${left ? " soon" : ""}">${escapeHtml(trashLeftText(x.purgeAfter, now))}</span>
      </div>
      <button type="button" data-action="restore-trash" data-id="${escapeHtml(x.id)}" class="ghost small">Restore</button>
    </div>`;
}
function askRestoreTrash(id){
  const clubId = ui.currentClubId;
  const club = ui.club && ui.club.id === clubId ? ui.club : null;
  const item = club && (club.trash || []).find(x => x.id === id);
  if (!item) return;
  const s = item.summary || {};
  const isT = item.kind === "tournament";
  const parts = isT ? [s.teams ? plural(+s.teams, "team", "teams") : "", s.matches ? plural(+s.matches, "match", "matches") : ""].filter(Boolean) : [];
  askConfirm({
    title: `Restore ${trashItemTitle(item)}?`, icon: "↺", tone: "primary",
    body: isT
      ? `<p>It comes back${parts.length ? ` with its ${parts.join(" and ")}` : ""}: in the club's tournaments, standings and everyone's stats, on every phone.</p>`
      : `<p>It goes back into the club's matches${s.tournamentName ? ` and <b>${escapeHtml(s.tournamentName)}</b>` : ""} and everyone's stats, on every phone.</p>`,
    confirmLabel: "Restore", busyLabel: "Restoring…",
    onConfirm: () => restoreClubTrash(clubId, item).then(res => res.error ? res : reloadClubAfterDelete(clubId).then(() => undefined))
  });
}
