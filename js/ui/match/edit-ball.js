/* Cricket.lk — match: edit, add or remove a ball from ball by ball; set the final score by hand.
   Classic script, loaded in order by index.html; all files share one global scope (see CLAUDE.md "Code layout"). */
/* --- edit, add or remove a ball ---
   Ball by ball's chips are buttons for the match in progress (and a finished
   one still on its Result screen), and every over that's done ends in a "+".
   A tap opens this sheet: ui.ballEdit = { inn, seq, label, mode, where, fill,
   base, d, need, supply, supplied, error }.
   - mode "edit": ball `seq` becomes the draft `d` (kind, runs, wicketType,
     extra, endComingIn, outEnd, fielder), and the draft can also say who
     faced it (`faced`: the batter recorded at the other end -> swapEnds, the
     two were the other way round from here on) and who bowled its over
     (`bowler`, or `bowlerOther` + `bowlerTyped` for a name not listed) --
     see ballEditPlayers;
   - mode "add": a new ball `d` goes in just `where` ("before"/"after") `seq`;
   - mode "remove": ball `seq` comes out. Taking out a legal ball moves every
     later ball along, so the sheet asks (a "?") whether a ball was missed
     instead: `fill` "over"/"end" adds the missing ball `d` at the end of that
     over / the innings in the same change -- the only way to fix a finished
     match, which must stay finished.
   `base` "edit": add/remove was opened from the edit sheet, Back returns to it.
   Everything is one replayMatch (ENGINE) on a copy with a list of changes;
   when the log can't say who batted or bowled next (`need`), the sheet asks
   and tries again with that name in `supply`. The shared confirmation sheet
   shows old -> new before anything changes, and the change is snapshotted
   first, so Undo walks it back. */
const BALL_EDIT_KINDS = [["run", "Runs"], ["wide", "Wide"], ["noball", "No ball"], ["bye", "Bye"], ["legbye", "Leg bye"], ["wicket", "Wicket"]];

// ⋯ Match options → "Edit an earlier ball": the scorecard sheet, on ball by ball.
function openEditBalls(){
  ui.matchMenu = null;
  if (!state.match) return;
  ui.liveScorecard = state.match.status;
  ui.scorecard = { inn: null, mode: "balls" };
  render();
}

/* Only the match on this device, while it's being scored or on its Result
   screen -- an archived match from a list (ui.matchDetail) is never edited.
   A forfeited match too: it stays forfeited (settleMatchStatus, ENGINE). */
function ballEditAllowed(match){
  return !!(match && match === state.match && !match.resultOnly && !ui.awayFromMatch);
}

function ballEditEvent(match, idx, seq){
  const inn = match.innings[idx];
  const all = [...inn.overs.flatMap(o => o.events), ...inn.currentOverEvents];
  return all.find(ev => ev.seq === seq) || null;
}

// (faced / bowler*: who faced it and who bowled the over, edit mode only)
const BALL_DRAFT_PLAYERS = { faced: "striker", bowler: null, bowlerOther: false, bowlerTyped: "" };
function emptyBallDraft(){
  return Object.assign({ kind: "run", runs: 0, wicketType: null, extra: "", endComingIn: "striker", outEnd: null, fielder: "" }, BALL_DRAFT_PLAYERS);
}
function ballDraftFrom(ev){
  return Object.assign({
    kind: ev.kind, runs: ev.runs || 0, wicketType: ev.wicketType || null, extra: ev.extra || "",
    endComingIn: ev.endComingIn || "striker", outEnd: ev.outEnd || null, fielder: ev.fielder || ""
  }, BALL_DRAFT_PLAYERS);
}
// Anything asked for (a name, an error) belonged to the old draft.
function resetBallEditAsks(be){
  be.need = null; be.supply = { batters: [], bowlers: [] }; be.supplied = []; be.error = null;
}

function openBallEdit(idx, seq, label){
  const m = state.match;
  if (!ballEditAllowed(m)) return;
  const act = editableBall(m, idx, seq);
  if (!act) return;
  ui.ballEdit = { inn: idx, seq, label: label || "", mode: "edit", where: null, fill: null, base: null, d: ballDraftFrom(act.ev) };
  resetBallEditAsks(ui.ballEdit);
  render();
}
// Ball by ball's "+" at the end of an over: a new ball after its last one.
function openAddBall(idx, seq, where, label){
  const m = state.match;
  if (!ballEditAllowed(m) || !editableBall(m, idx, seq)) return;
  ui.ballEdit = { inn: idx, seq, label: label || "", mode: "add", where: where === "before" ? "before" : "after", fill: null, base: null, d: emptyBallDraft() };
  resetBallEditAsks(ui.ballEdit);
  render();
}

function closeBallEdit(){
  ui.ballEdit = null;
  render();
}

/* From the edit sheet: "add-before" / "add-after" / "remove", or "edit"
   (Back). Removing a ball the plain way would leave a finished match
   unfinished (or a started chase without its first innings): the missing
   ball is then needed, so it starts at the end of the over. */
function ballEditMode(mode){
  const be = ui.ballEdit;
  const m = state.match;
  if (!be || !ballEditAllowed(m)) return;
  readBallEditFielder(be);
  if (mode === "edit"){
    const act = editableBall(m, be.inn, be.seq);
    if (!act) return;
    Object.assign(be, { mode: "edit", where: null, fill: null, base: null, d: ballDraftFrom(act.ev) });
  } else if (mode === "add-before" || mode === "add-after"){
    Object.assign(be, { mode: "add", where: mode === "add-before" ? "before" : "after", fill: null, base: be.mode === "edit" ? "edit" : be.base, d: emptyBallDraft() });
  } else if (mode === "remove"){
    Object.assign(be, { mode: "remove", where: null, fill: null, base: be.mode === "edit" ? "edit" : be.base, d: emptyBallDraft() });
    if (removalChoices(m, be).blocked) be.fill = "over";
  }
  resetBallEditAsks(be);
  raiseBallEditNeed(m, be);
  render();
}
function ballEditFill(value){
  const be = ui.ballEdit;
  if (!be || be.mode !== "remove") return;
  readBallEditFielder(be);
  be.fill = value === "over" || value === "end" ? value : null;
  be.d = emptyBallDraft();
  resetBallEditAsks(be);
  raiseBallEditNeed(state.match, be);
  render();
}

/* One tap in the sheet: change one draft field. */
function ballEditSet(field, value){
  const be = ui.ballEdit;
  if (!be) return;
  const d = be.d;
  readBallEditFielder(be);
  if (field === "kind"){
    d.kind = value;
    if (value === "bye" || value === "legbye") d.runs = Math.max(1, d.runs || 0);
    if (value === "wicket"){ d.runs = 0; if (!d.wicketType) d.wicketType = null; }
  } else if (field === "runs") d.runs = parseInt(value, 10) || 0;
  else if (field === "extra") d.extra = value;
  else if (field === "wicketType") d.wicketType = value;
  else if (field === "endComingIn"){ d.endComingIn = value; d.outEnd = null; }
  else if (field === "outEnd") d.outEnd = value;
  else if (field === "faced") d.faced = value === "nonStriker" ? "nonStriker" : "striker";
  else if (field === "bowler"){ d.bowler = value; d.bowlerOther = false; }
  else if (field === "bowlerOther"){ d.bowlerOther = true; d.bowler = null; }
  if (d.kind === "wicket"){
    const fh = (ballEditSubject(state.match, be).ev || {}).freeHit;
    const allowed = wicketTypesFor(fh, d.extra);
    if (d.wicketType && !allowed.includes(d.wicketType)) d.wicketType = null;
    if (!d.wicketType && allowed.length === 1) d.wicketType = allowed[0];
    if (d.wicketType !== "runout") d.runs = 0;
  }
  resetBallEditAsks(be);
  raiseBallEditNeed(state.match, be);
  render();
}
// A change the log can't follow (one more wicket, an over ending at another
// ball) is asked about at once, as a "?" in the sheet.
function raiseBallEditNeed(m, be){
  const pv = ballEditPreview(m, be);
  if (pv.need) be.need = pv.need;
}

/* The fielder and "someone else bowled it" boxes are typed, not tapped: keep
   what's in them in the draft, so a re-render (a tap, an error, a "who came
   in?" question) never loses it. */
function readBallEditFielder(be){
  const input = document.querySelector('#ball-edit-form input[name="fielder"]');
  if (input) be.d.fielder = input.value;
  const bowler = document.querySelector('#ball-edit-form input[name="bowlerName"]');
  if (bowler) be.d.bowlerTyped = bowler.value;
}
/* The fielder box's "+ Add" (comboAddTyped): someone who isn't on the list,
   asked about and now the fielder; fielderNameOk lets this name through at
   Save, and the answer (which player, or someone new) goes to
   registerMatchPlayer once the change is saved. */
function ballEditFielderAdded(name, pick){
  const be = ui.ballEdit;
  if (!be) return;
  be.d.fielder = name; be.d.fielderAdded = name; be.d.fielderPick = pick || null; be.error = null;
  render();
}

/* Who faced the ball and who bowled its over, as replayMatch changes:
   { swapEnds, bowler } (only what the draft changes; edit mode only). */
function ballEditPlayers(m, be){
  if (be.mode !== "edit" || m.anonymous) return {};
  const d = be.d, out = {};
  if (d.faced === "nonStriker") out.swapEnds = true;
  const name = d.bowlerOther ? unnamedTarget(m, resolveTypedName(d.bowlerTyped || "")) : d.bowler;
  const sp = name ? ballSpell(m.innings[be.inn], be.seq) : null;
  if (name && sp && name.toLowerCase() !== sp.name.toLowerCase()) out.bowler = name;
  return out;
}
// Why the draft's players can't be saved, or null.
function ballEditPlayersError(m, be){
  const d = be.d;
  if (be.mode !== "edit") return null;
  if (d.bowlerOther && !(d.bowlerTyped || "").trim()) return "Enter who bowled the over, or pick a bowler above.";
  const pk = ballEditPlayers(m, be);
  return pk.bowler ? overBowlerError(m, be.inn, be.seq, pk.bowler) : null;
}

// Two events are the same ball if every field matches (in any order).
function sameBallEvent(a, b){
  const norm = e => JSON.stringify(Object.keys(e).filter(k => k !== "seq" && e[k] !== undefined).sort().map(k => [k, e[k]]));
  return norm(a) === norm(b);
}

// Does the sheet show the ball form? Not for a plain removal.
function ballEditHasDraft(be){
  return be.mode !== "remove" || !!be.fill;
}

/* Where the missing ball goes when one is taken out: after the last other
   ball of that over ("over"), or after the last ball of the innings ("end"). */
function ballEditFillAnchor(m, be){
  const inn = m.innings[be.inn];
  const balls = inningsBalls(inn).filter(b => b.seq !== be.seq && b.seq != null && editableBall(m, be.inn, b.seq));
  const ctx = ballContext(inn, be.seq);
  const pool = be.fill === "over" ? balls.filter(b => ctx && b.over.events === ctx.over.events) : balls;
  const last = pool[pool.length - 1];
  return last ? { seq: last.seq, insert: "after", label: last.label } : { seq: be.seq, insert: "before", label: ctx ? ctx.label : be.label };
}

// The sheet as a list of replayMatch changes; `ev` is the draft as an event.
function ballEditChanges(m, be, ev){
  const at = { inn: be.inn, seq: be.seq };
  if (be.mode === "edit"){
    const pk = ballEditPlayers(m, be);
    return [Object.assign(at, { ev }, pk.swapEnds ? { swapEnds: true } : {}, pk.bowler ? { bowler: pk.bowler } : {})];
  }
  if (be.mode === "add") return [Object.assign(at, { ev, insert: be.where })];
  const out = [Object.assign(at, { ev: null })];
  if (be.fill){
    const a = ballEditFillAnchor(m, be);
    out.push({ inn: be.inn, seq: a.seq, ev, insert: a.insert });
  }
  return out;
}

/* The ball the form describes and who was where on it: the ball itself when
   editing, or -- for a new ball -- where a replay puts it (worked out with a
   dot ball, since only its position matters). { act (log entry: striker,
   nonStriker, bowler), ev (its over event, for the free hit) }. */
function ballEditSubject(m, be){
  if (be.mode === "edit" || !ballEditHasDraft(be)) return { act: editableBall(m, be.inn, be.seq), ev: ballEditEvent(m, be.inn, be.seq) };
  const res = replayMatch(m, ballEditChanges(m, be, { kind: "run", runs: 0 }), be.supply);
  const nm = res.match || res.partial, q = res.added && res.added[0];
  return nm && q ? { act: editableBall(nm, be.inn, q), ev: ballEditEvent(nm, be.inn, q) } : { act: null, ev: null };
}

// The draft as a recordBall event, or { error }. `preview`: only what
// changes the score -- the fielder is checked when it's saved.
function ballEditToEvent(match, be, preview){
  const d = be.d;
  const inn = match.innings[be.inn];
  if (d.kind !== "wicket") return { ev: { kind: d.kind, runs: d.runs } };
  if (!d.wicketType) return { error: "Pick how the batter was out." };
  const ev = { kind: "wicket", wicketType: d.wicketType };
  if (d.extra) ev.extra = d.extra;
  if (d.wicketType === "runout"){
    const act = ballEditSubject(match, be).act;
    if (act && !act[d.endComingIn]) return { error: "Nobody was batting at that end on this ball." };
    Object.assign(ev, { runs: d.runs, endComingIn: d.endComingIn, outEnd: d.outEnd || d.endComingIn });
  }
  if (!preview && WICKET_FIELDER_TYPES.includes(d.wicketType)){
    const fielder = match.anonymous ? "" : resolveTypedName(d.fielder);
    const required = d.wicketType === "runout" ? match.requireFielderOnRunout : d.wicketType === "caught" ? match.requireFielderOnCatch : false;
    if (required && !fielder) return { error: `This match needs the ${d.wicketType === "runout" ? "run-out taker" : "catch taker"} named.` };
    if (fielder){
      const conflict = playerSideConflict(match, fielder, inn.bowlingTeam);
      if (conflict) return { error: conflict };
      // The box is a search: a name off its list (or added with + Add), never a half-typed one.
      if (!fielderNameOk(match, inn.bowlingTeam, fielder, [d.fielderAdded])) return { error: FIELDER_PICK_ERROR };
      ev.fielder = fielder;
    }
  }
  return { ev };
}

/* Removing a ball: does it need the "was a ball missed?" question, and can
   it be taken out on its own? `blocked` is why not (a finished match has to
   stay finished; a started chase needs its first innings over). */
function removalChoices(m, be){
  const inn = m.innings[be.inn];
  const ctx = ballContext(inn, be.seq);
  const balls = inningsBalls(inn);
  const legal = !!ctx && !/^(Wd|Nb)/.test(ctx.ev.display);
  const isLast = balls.length && balls[balls.length - 1].seq === be.seq;
  const plain = replayMatch(m, [{ inn: be.inn, seq: be.seq, ev: null }], be.supply);
  let blocked = null;
  if (plain.error) blocked = plain.error;
  else if (m.status === "complete" && plain.match && plain.match.status !== "complete") blocked = "The match is finished, so it has to stay finished: with this ball taken out, it wouldn't be.";
  const over = ballEditFillAnchor(m, Object.assign({}, be, { fill: "over" }));
  const end = ballEditFillAnchor(m, Object.assign({}, be, { fill: "end" }));
  return { ask: !!blocked || (legal && (!isLast || inn.complete)), blocked, overNumber: ctx ? ctx.over.number : null, sameEnd: over.seq === end.seq && over.insert === end.insert, endLabel: end.label };
}

function ballEditSave(){
  const m = state.match;
  const be = ui.ballEdit;
  if (!be || !ballEditAllowed(m)) return;
  const form = document.getElementById("ball-edit-form");
  const act = editableBall(m, be.inn, be.seq);
  if (!act){ closeBallEdit(); return; }
  readBallEditFielder(be);
  let ev = null;
  if (ballEditHasDraft(be)){
    const r = ballEditToEvent(m, be);
    if (r.error){ be.error = r.error; render(); return; }
    ev = r.ev;
    const playersErr = ballEditPlayersError(m, be);
    if (playersErr){ be.error = playersErr; render(); return; }
    const pk = ballEditPlayers(m, be);
    if (be.mode === "edit" && sameBallEvent(act.ev, ev) && !pk.swapEnds && !pk.bowler){ be.error = "Nothing has changed yet."; render(); return; }
  }
  if (be.mode === "remove" && !be.fill){
    const blocked = removalChoices(m, be).blocked;
    if (blocked){ be.error = blocked; render(); return; }
  }
  // A name the replay asked for last time (who came in / who bowled next).
  if (be.need){
    const name = resolveTypedName(form ? new FormData(form).get("newName") : "");
    if (!name){ be.error = be.need.kind === "batter" ? "Enter who came in to bat." : "Enter who bowled that over."; render(); return; }
    const needInn = m.innings[be.need.inn];
    const conflict = playerSideConflict(m, name, be.need.kind === "batter" ? needInn.battingTeam : needInn.bowlingTeam);
    if (conflict){ be.error = conflict; render(); return; }
    if (be.need.kind === "bowler" && be.need.last && name.toLowerCase() === be.need.last.toLowerCase()){
      be.error = `${name} bowled the over before, so can't bowl this one.`; render(); return;
    }
    be.supply[be.need.kind === "batter" ? "batters" : "bowlers"].push(name);
    be.supplied.push({ name, team: be.need.kind === "batter" ? needInn.battingTeam : needInn.bowlingTeam });
  }
  const res = replayMatch(m, ballEditChanges(m, be, ev), be.supply);
  if (res.need){
    be.need = res.need; be.error = null;
    render();
    const input = document.querySelector('#ball-edit-form input[name="newName"]');
    if (input) input.value = "";
    return;
  }
  if (res.error){ be.error = res.error; be.need = null; render(); return; }
  if (m.status === "complete" && res.match.status !== "complete"){
    be.error = "This would mean the match isn't over any more. After the result, a change has to keep the match finished.";
    render(); return;
  }
  askBallEditConfirm(m, res, ev);
}

// The sheet's heading: "Edit ball 3.4", "Add a ball after 3.6", "Remove ball 3.4".
function ballEditTitle(be){
  if (be.mode === "add") return `Add a ball ${be.where} ${be.label}`;
  return `${be.mode === "remove" ? "Remove" : "Edit"} ball ${be.label}`;
}

function askBallEditConfirm(m, res, ev){
  const be = ui.ballEdit;
  const nm = res.match;
  const oldEv = ballEditEvent(m, be.inn, be.seq);
  const newEv = be.mode === "edit" ? ballEditEvent(nm, be.inn, be.seq) : null;
  const pk = ballEditPlayers(m, be);
  const inn = m.innings[be.inn];
  // A fielder added with "+ Add": the answer to "Which …?" (or someone new), for registerMatchPlayer.
  const fielderPick = ev && ev.fielder && be.d.fielderAdded && ev.fielder.toLowerCase() === be.d.fielderAdded.toLowerCase() ? be.d.fielderPick || undefined : undefined;
  const addedSeq = res.added && res.added[0];
  const added = addedSeq != null ? ballContext(nm.innings[be.inn], addedSeq) : null;
  const addLine = added ? `<span class="arrow">+</span> ${ballChipHtml(added.ev)} <span class="hint">as ball ${escapeHtml(added.label)}</span>` : "";
  // (the logged events: an over event also says who faced it)
  const newAct = be.mode === "edit" ? editableBall(nm, be.inn, be.seq) : null;
  const sameBall = !!newAct && sameBallEvent(editableBall(m, be.inn, be.seq).ev, newAct.ev);
  const diff = be.mode === "edit" ? (sameBall ? ballChipHtml(oldEv) : `${ballChipHtml(oldEv)} <span class="arrow">→</span> ${ballChipHtml(newEv)}`)
    : be.mode === "add" ? addLine
    : `${ballChipHtml(oldEv)} <span class="arrow">→</span> <b>removed</b>${addLine ? ` ${addLine}` : ""}`;
  const lines = scoreChangeLines(m, nm);
  const result = m.result !== nm.result && nm.result ? `<li>Result: <b>${escapeHtml(nm.result)}</b></li>` : "";
  const players = pk.swapEnds || pk.bowler ? playerChangeLines(m, nm, be.inn) : "";
  const fresh = pk.bowler && unlistedNames(m, [{ name: pk.bowler, teamKey: inn.bowlingTeam }]).length;
  const supplied = be.supplied.slice();
  const title = be.mode === "add" ? `${ballEditTitle(be)}?`
    : be.mode === "remove" ? `Remove ball ${be.label}${added ? " and add the missing one" : ""}?` : `Change ball ${be.label}?`;
  askConfirm({
    title, icon: be.mode === "add" ? "+" : "✎", tone: "primary",
    body: `
      <p class="ball-edit-diff">${diff}</p>
      ${lines || result ? `<ul class="ball-edit-notes">${lines}${result}</ul>` : `<p>The score stays the same.</p>`}
      ${res.notes.length ? `<ul class="ball-edit-notes">${res.notes.map(t => `<li>${escapeHtml(t)}</li>`).join("")}</ul>` : ""}
      ${players ? `<ul class="ball-edit-notes">${players}</ul>` : ""}
      ${fresh ? `<p class="hint">${escapeHtml(pk.bowler)} isn't on ${escapeHtml(teamName(m, inn.bowlingTeam))}'s list yet: they'll be added as a new player.</p>` : ""}
      <p class="hint">Every later ball is worked out again from here. Undo brings the old version back.</p>`,
    confirmLabel: be.mode === "add" ? "Add ball" : be.mode === "remove" ? "Remove ball" : "Save change",
    onConfirm: () => {
      applyBallEdit(m, nm);
      if (ev && ev.fielder) registerMatchPlayer(ev.fielder, nm.innings[be.inn].bowlingTeam, fielderPick);
      if (pk.bowler) registerMatchPlayer(pk.bowler, nm.innings[be.inn].bowlingTeam);
      supplied.forEach(p => registerMatchPlayer(p.name, p.team));
    }
  });
}

function ballChipHtml(e, extraCls){
  const cls = e.isWicket ? " wicket" : /^(Wd|Nb)/.test(e.display) ? " extra" : "";
  return `<span class="chip${cls}${extraCls ? " " + extraCls : ""}">${escapeHtml(e.display)}</span>`;
}
function inningsScoreText(i){
  return i ? `${i.runs}-${i.wickets} (${oversDisplay(i.legalBalls || 0, i.ballsPerOver)})` : "—";
}
// "<li>Lions 45-2 (6.3) → 49-2 (6.3)</li>" for each innings the change moves.
function scoreChangeLines(m, nm){
  const inns = nm.innings.length > m.innings.length ? nm.innings : m.innings;
  return inns.map((x, n) => {
    const before = m.innings[n], after = nm.innings[n];
    const was = before ? inningsScoreText(before) : "yet to bat";
    if (before && after && was === inningsScoreText(after) && !!before.complete === !!after.complete) return "";
    const now = after ? inningsScoreText(after) + (after.complete && !(before && before.complete) ? ", innings over"
      : !after.complete && before && before.complete ? ", innings not over" : "") : "cleared";
    return `<li><b>${escapeHtml(teamName(m, x.battingTeam))}</b> <span class="n">${was} → ${now}</span></li>`;
  }).join("");
}

// "<li>Dilo 8 (7) c Ruwan b Kamal → 6 (6) not out</li>" for each batter and
// bowler in innings `idx` whose line the change moves.
function playerChangeLines(m, nm, idx){
  const a = m.innings[idx], b = nm.innings[idx];
  if (!a || !b || m.anonymous) return "";
  const bat = s => s ? `${s.runs} (${s.balls}) ${batterStatusText(s)}` : "didn't bat";
  const bowl = (inn, n) => inn.bowling.stats[n] ? bowlerFigs(inn.bowling.stats[n], inn.ballsPerOver) : "didn't bowl";
  const both = (x, y) => [...x, ...y.filter(n => !x.includes(n))];
  const rows = [];
  both(b.batting.order, a.batting.order).forEach(n => { const o = bat(a.batting.stats[n]), w = bat(b.batting.stats[n]); if (o !== w) rows.push([n, o, w]); });
  both(b.bowling.order, a.bowling.order).forEach(n => { const o = bowl(a, n), w = bowl(b, n); if (o !== w) rows.push([n, o, w]); });
  return rows.map(([n, o, w]) => `<li><b>${escapeHtml(liveName(n))}</b> <span class="n">${escapeHtml(o)} → ${escapeHtml(w)}</span></li>`).join("");
}

/* What the sheet would do, worked out on a copy on every render (cheap: a
   replay or two). { pending } while the draft is incomplete (no dismissal
   picked), { error }, or { match (the replayed match, or as far as it got),
   need, left (later balls that can't be worked out until `need` is
   answered), notes, added (the new ball's id) }. */
function ballEditPreview(m, be){
  let ev = null;
  if (ballEditHasDraft(be)){
    const r = ballEditToEvent(m, be, true);
    if (r.error) return { pending: r.error };
    ev = r.ev;
    const playersErr = ballEditPlayersError(m, be);
    if (playersErr) return { pending: playersErr };
  }
  const res = replayMatch(m, ballEditChanges(m, be, ev), be.supply);
  if (res.error) return { error: res.error };
  return { match: res.match || res.partial, need: res.need || null, left: res.left || 0, notes: res.notes || [], added: res.added || [] };
}

/* The panel at the top of the sheet: the over as it was recorded (the ball
   tapped ringed; struck through when it's being removed), the same stretch
   with the change, the ball the form describes (score before it, the ball,
   score after it), and the innings total before -> after. Anything the
   change leaves unknown until the scorer answers below is a "?". */
function renderBallEditContext(m, be){
  const inn = m.innings[be.inn];
  const ctx = ballContext(inn, be.seq);
  if (!ctx) return "";
  const bpo = inn.ballsPerOver;
  const pv = ballEditPreview(m, be);
  const nInn = pv.match ? pv.match.innings[be.inn] : null;
  const q = `<span class="chip unknown">?</span>`;
  const sc = x => `${x.runs}-${x.wickets}`;
  // The ball the form is about: this one (edit) or the new one (add / the missing ball).
  const focusSeq = be.mode === "edit" ? be.seq : pv.added && pv.added[0];
  const nCtx = nInn && focusSeq != null ? ballContext(nInn, focusSeq) : null;
  const pk = ballEditPlayers(m, be);
  const changed = be.mode !== "edit" || (!!nCtx && !sameBallEvent(ctx.ev, nCtx.ev)) || !!(pk.swapEnds || pk.bowler);
  const overChips = (events, ring, cls, unknown) => events.map(e => ballChipHtml(e, e.seq === ring ? cls : "")).join("")
    + (unknown ? q.repeat(Math.min(unknown, bpo)) : "");
  // The over the change lands in, worked out again (cut short where a name is needed).
  const shown = (() => {
    if (!nInn || !changed) return null;
    if (nCtx) return nCtx;
    // a plain removal: the over the next ball (or the one before) now sits in
    const balls = inningsBalls(inn), i = balls.findIndex(b => b.seq === be.seq);
    const near = [...balls.slice(i + 1), ...balls.slice(0, i).reverse()].find(b => ballContext(nInn, b.seq));
    return near ? ballContext(nInn, near.seq) : null;
  })();
  const after = shown ? (() => {
    const unknown = pv.need ? Math.max(0, ctx.over.events.length - shown.over.events.length) || (pv.left ? 1 : 0) : 0;
    const by = !m.anonymous && shown.over.bowler && shown.over.bowler !== ctx.over.bowler ? ` · ${escapeHtml(liveName(shown.over.bowler))}` : "";
    return `<div class="bec-over"><span class="bec-k">With this change · over ${shown.over.number}${by}</span><div class="chips">${overChips(shown.over.events, nCtx ? focusSeq : null, "this", unknown)}</div></div>`;
  })() : "";
  const total = (() => {
    if (!pv.match || !changed) return "";
    if (pv.need) return `<li><b>${escapeHtml(teamName(m, inn.battingTeam))}</b> <span class="n">${inningsScoreText(inn)} → ?</span> <span class="hint">(answer below)</span></li>`;
    return scoreChangeLines(m, pv.match);
  })();
  const result = pv.match && !pv.need && changed && pv.match.result !== m.result
    ? `<li>Result: <b>${pv.match.result ? escapeHtml(pv.match.result) : "not decided yet"}</b></li>` : "";
  const later = pv.need && pv.left ? `<p class="bec-unknown">${q} ${pv.left} later ball${pv.left === 1 ? "" : "s"}, from ${escapeHtml(pv.need.label)}, can't be worked out until you say who ${pv.need.kind === "batter" ? "came in" : "bowled"}.</p>` : "";
  const notes = pv.match && changed && pv.notes.length
    ? `<ul class="ball-edit-notes">${pv.notes.map(t => `<li${/Check it/.test(t) ? ` class="bec-check"` : ""}>${/Check it/.test(t) ? `${q} ` : ""}${escapeHtml(t)}</li>`).join("")}</ul>` : "";
  const playerLines = pv.match && !pv.need && (pk.swapEnds || pk.bowler) ? playerChangeLines(m, pv.match, be.inn) : "";
  const ballLine = !ballEditHasDraft(be) ? "" : (() => {
    const was = be.mode === "edit" ? ctx : null;
    const before = nCtx ? nCtx.before : was ? was.before : null;
    return `
      <div class="bec-grid">
        <div><span class="bec-k">Before ${be.mode === "edit" ? "this" : "the new"} ball</span><span class="bec-v n">${before ? sc(before) : "?"}</span><span class="bec-s n">${before ? `${oversDisplay(before.balls, bpo)} ov` : ""}</span></div>
        <div><span class="bec-k">${be.mode === "edit" ? "This ball" : `New ball${nCtx ? ` ${escapeHtml(nCtx.label)}` : ""}`}</span><span class="bec-v">${nCtx ? ballChipHtml(nCtx.ev) : q}</span><span class="bec-s n">${nCtx ? `+${nCtx.after.runs - nCtx.before.runs}${nCtx.after.wickets > nCtx.before.wickets ? " · wkt" : ""}` : escapeHtml(pv.pending || pv.error || "")}</span></div>
        <div><span class="bec-k">After ${be.mode === "edit" ? "this" : "the new"} ball</span><span class="bec-v n">${nCtx ? sc(nCtx.after) : "?"}</span><span class="bec-s n">${nCtx ? `${oversDisplay(nCtx.after.balls, bpo)} ov` : ""}${be.mode === "edit" && changed && nCtx && sc(nCtx.after) !== sc(ctx.after) ? ` · was ${sc(ctx.after)}` : ""}</span></div>
      </div>`;
  })();
  const ringCls = be.mode === "remove" ? "this gone" : be.mode === "edit" ? "this" : "anchor";
  return `
    <div class="ball-edit-context">
      <div class="bec-over"><span class="bec-k">Over ${ctx.over.number}${ctx.over.bowler && !m.anonymous ? ` · ${escapeHtml(liveName(ctx.over.bowler))}` : ""} · as recorded</span><div class="chips">${overChips(ctx.over.events, be.seq, ringCls, 0)}</div></div>
      ${after}
      ${ballLine}
      ${pv.error && !ballEditHasDraft(be) ? `<p class="bec-unknown">${escapeHtml(pv.error)}</p>` : ""}
      ${total || result ? `<ul class="ball-edit-notes bec-total">${total}${result}</ul>` : `<p class="bec-same">Innings total <b class="n">${inningsScoreText(inn)}</b>${changed && pv.match ? " · stays the same" : ""}</p>`}
      ${later}
      ${notes}
      ${playerLines ? `<ul class="ball-edit-notes">${playerLines}</ul>` : ""}
    </div>`;
}

/* Put a match's new version into its archive entry, in place: same id and
   completedAt, re-queued for the cloud. Used after a ball edit of a finished
   match, when a reopened match finishes again, and by Undo. */
function replaceArchivedMatch(id, next){
  const prev = state.matchHistory[id];
  const archived = Object.assign(archivedCopy(next), { id, completedAt: prev.completedAt });
  state.matchHistory[id] = archived;
  keepMatchLogs(id, next);
  if (next.clubId) syncMatchToCloud(next, archived);
  return archived;
}

/* --- editing a finished match from history ---
   A finished match's scorecard sheet (ui.matchDetail) offers "Edit match"
   for a match archived on this device: it comes back as the match on
   screen, on its Result screen with ball by ball open and its logs put back
   (matchWithLogs), so everything above works on it -- edit, add or remove a
   ball, set the final score, reopen an innings, Undo -- and each change
   replaces its archive entry in place (`archivedId`). `editingFromHistory`
   makes Result say so and its exit button read "Done". Not while another
   match is going: there's only one match on screen. A club match is first
   checked against its cloud copy (takeNewerCloudCopy). */
function historyEditBlocked(m){
  if (!m || !m.id) return "none";
  if (m.resultOnly) return "This result was entered by hand, so there are no balls to edit.";
  if (!state.matchHistory[m.id]) return "This match was scored on another phone, so it can only be edited on that one.";
  if (state.match) return "Finish or leave the match on screen first, then come back to edit this one.";
  return null;
}
/* A club match can be put right in the cloud after this device archived it
   (a player's name fixed, say). Editing the old local copy would sync it back
   over that, so -- online, with no upload of this match still queued here --
   the cloud's version replaces the local one first when its scorecard
   differs. The kept log described the old version, so it goes too, and the
   innings are rebuilt from the cloud scorecard instead (matchWithLogs).
   Offline, or with no cloud copy, the local copy is used as it is. */
function cloudCopyWorthChecking(id){
  const local = state.matchHistory[id];
  return !!(local && local.clubId && supabaseClient && session && !session.offline
    && !outbox.some(op => op.kind === "match" && op.args && op.args.id === id));
}
async function takeNewerCloudCopy(id){
  if (!cloudCopyWorthChecking(id)) return false;
  const local = state.matchHistory[id];
  let cloud = null;
  try {
    const { data, error } = await supabaseClient.from("matches").select("data").eq("id", id).maybeSingle();
    if (error) return false;
    cloud = data && data.data;
  } catch (_){ return false; }
  if (!cloud || !Array.isArray(cloud.innings)) return false;
  const card = x => canonicalJson([x.teamA, x.teamB, x.result, x.motm || null, x.innings, x.superOvers || null, !!x.forfeited, x.forfeitedBy || null]);
  if (card(cloud) === card(local)) return false;
  state.matchHistory[id] = Object.assign({}, local, { teamA: cloud.teamA, teamB: cloud.teamB, result: cloud.result, motm: cloud.motm, innings: cloud.innings, superOvers: cloud.superOvers,
    forfeited: cloud.forfeited, forfeitedBy: cloud.forfeitedBy,
    // who each name is: the cloud's (it may have linked more, supabase/025), over this phone's
    playerIds: Object.assign({}, local.playerIds, cloud.playerIds) });
  if (!cloud.forfeited){ delete state.matchHistory[id].forfeited; delete state.matchHistory[id].forfeitedBy; }
  const store = matchLogStore();
  delete store[id];
  DB.save(MATCH_LOGS_KEY, store);
  save();
  return true;
}
function openMatchFromHistory(id){
  if (historyEditBlocked(state.matchHistory[id])) return;
  if (cloudCopyWorthChecking(id)) return takeNewerCloudCopy(id).then(() => showMatchFromHistory(id));
  showMatchFromHistory(id);
}
function showMatchFromHistory(id){
  if (historyEditBlocked(state.matchHistory[id])) return; // a match was started meanwhile
  const m = matchWithLogs(id);
  delete m.id; delete m.completedAt;
  m.archivedId = id; m.editingFromHistory = true;
  state.match = m; state.snapshots = [];
  ui = defaultUi();
  ui.showFullScorecard = true; ui.scorecard = { inn: null, mode: "balls" };
  save(); render();
}

/* Swap in the replayed match. A finished match was archived (and maybe
   synced) already: its archive entry is replaced in place, same id, and the
   club copy is queued again. Player of the match is worked out again unless
   the scorer had picked someone else who still played. */
function applyBallEdit(old, next){
  pushSnapshot();
  if (old.archivedId && state.matchHistory[old.archivedId]){
    const points = pointsPresetFor(old);
    const auto = pickMatchMOTM(old, points);
    const kept = old.motm && old.motm !== auto && Array.from(matchPlayerNames(next)).includes(old.motm);
    next.motm = kept ? old.motm : pickMatchMOTM(next, points);
    state.match = next;
    replaceArchivedMatch(old.archivedId, next);
  } else {
    state.match = next;
    maybeArchiveCompletedMatch(next);
  }
  ui.ballEdit = null; ui.scoreSet = null; ui.pickDismissed = null; ui.pendingExtra = null; resetWicketUi();
  save();
}

function renderBallEditModal(m){
  const be = ui.ballEdit;
  const inn = m.innings[be.inn];
  const act = editableBall(m, be.inn, be.seq);
  const orig = ballEditEvent(m, be.inn, be.seq);
  if (!act || !orig) return "";
  const d = be.d;
  const subject = ballEditSubject(m, be);
  // (with "the other batter faced it", the ends the run-out tiles name swap too)
  const sAct = be.mode === "edit" && d.faced === "nonStriker" && act.striker && act.nonStriker
    ? Object.assign({}, act, { striker: act.nonStriker, nonStriker: act.striker }) : subject.act || {};
  const fh = !!(subject.ev && subject.ev.freeHit);
  const name = n => n ? escapeHtml(liveName(n)) : "—";
  const tile = (field, value, label, on, sub) => `<button type="button" data-action="ball-edit-set" data-field="${field}" data-value="${escapeHtml(value)}" class="${on ? "active" : ""}">${label}${sub ? `<span class="sub">${sub}</span>` : ""}</button>`;
  const editing = be.mode === "edit" ? orig : null;
  const kinds = BALL_EDIT_KINDS.filter(([k]) =>
    (k !== "wide" || m.wideEnabled || (editing && (editing.kind === "wide" || editing.extra === "wide")))
    && (k !== "noball" || m.noBallEnabled || (editing && (editing.kind === "noball" || editing.extra === "noball"))));
  const runPad = (from, to, more) => {
    const out = [];
    for (let n = from; n <= to; n++) out.push(`<button type="button" data-action="ball-edit-set" data-field="runs" data-value="${n}" class="run-btn ${d.runs === n ? "active" : ""}">${n}</button>`);
    // Seven or more (overthrows): the value it has, and a tile that adds one more.
    if (more){
      if ((d.runs || 0) > to) out.push(`<button type="button" data-action="ball-edit-set" data-field="runs" data-value="${d.runs}" class="run-btn active">${d.runs}</button>`);
      const next = Math.max(to + 1, (d.runs || 0) + 1);
      out.push(`<button type="button" data-action="ball-edit-set" data-field="runs" data-value="${next}" class="run-btn" aria-label="${next} runs">${(d.runs || 0) > to ? "+1" : `${to + 1}+`}</button>`);
    }
    return `<div class="run-pad small">${out.join("")}</div>`;
  };
  const runsAsk = { run: "Runs off the bat", wide: "Runs on top of the wide", noball: "Runs off the bat (or run) on top of the no-ball", bye: "Byes", legbye: "Leg byes" }[d.kind];
  const types = wicketTypesFor(fh, d.extra);
  const isRunout = d.kind === "wicket" && d.wicketType === "runout";
  const needsFielder = d.kind === "wicket" && WICKET_FIELDER_TYPES.includes(d.wicketType) && !m.anonymous;
  const outAt = d.outEnd || d.endComingIn;
  // This innings' bowlers too (a friendly's visitors aren't on any list), then the side's list.
  const fielderPool = [...inn.bowling.order, ...pickPoolAll(inn.bowlingTeam)]
    .filter((n, i, a) => a.findIndex(x => x.toLowerCase() === n.toLowerCase()) === i && !isUnnamedPlayer(n) && !playerSideConflict(m, n, inn.bowlingTeam));
  const needInn = be.need ? m.innings[be.need.inn] : null;
  const needPool = !be.need ? [] : be.need.kind === "batter"
    ? pickPoolAll(needInn.battingTeam).filter(n => !needInn.batting.order.some(x => x.toLowerCase() === n.toLowerCase()) && !playerSideConflict(m, n, needInn.battingTeam))
    : [...needInn.bowling.order, ...pickPoolAll(needInn.bowlingTeam)].filter((n, i, a) => a.indexOf(n) === i
      && (!be.need.last || n.toLowerCase() !== be.need.last.toLowerCase()) && !playerSideConflict(m, n, needInn.bowlingTeam));
  const choices = be.mode === "remove" ? removalChoices(m, be) : null;
  const fillTile = (value, label, sub, disabled) => `<button type="button" data-action="ball-edit-fill" data-value="${value}" class="${(be.fill || "") === value ? "active" : ""}" ${disabled ? "disabled" : ""}>${label}${sub ? `<span class="sub">${sub}</span>` : ""}</button>`;
  const ballForm = `
    <div class="section-label">${be.mode === "edit" ? "What happened?" : be.mode === "add" ? "What happened on the new ball?" : "What happened on the missing ball?"}</div>
    <div class="ball-edit-kinds">${kinds.map(([k, label]) => tile("kind", k, label, d.kind === k)).join("")}</div>
    ${d.kind !== "wicket" ? `
      <div class="section-label">${runsAsk}</div>
      ${runPad(d.kind === "bye" || d.kind === "legbye" ? 1 : 0, 6, true)}
    ` : `
      ${m.wideEnabled || m.noBallEnabled || d.extra ? `
        <div class="section-label">Off which ball?</div>
        <div class="ball-edit-kinds three">
          ${tile("extra", "", "Fair ball", !d.extra)}
          ${m.wideEnabled || d.extra === "wide" ? tile("extra", "wide", "Wide", d.extra === "wide") : ""}
          ${m.noBallEnabled || d.extra === "noball" ? tile("extra", "noball", "No ball", d.extra === "noball") : ""}
        </div>` : ""}
      <div class="section-label">How out?</div>
      <div class="wicket-types${types.length === 1 ? " solo" : ""}">
        ${types.map(t => `<button type="button" data-action="ball-edit-set" data-field="wicketType" data-value="${t}" class="${d.wicketType === t ? "active" : ""}">${DISMISSAL_WORDS[t]}</button>`).join("")}
      </div>
      ${isRunout ? `
        <div class="section-label">Who's out?</div>
        <div class="end-picker">
          ${tile("endComingIn", "striker", `<span class="role">Striker</span><span class="n">${name(sAct.striker)}</span>`, d.endComingIn === "striker").replace("<button ", `<button ${subject.act && !sAct.striker ? "disabled " : ""}`).replace('class="', 'class="end-tile ')}
          ${!subject.act || sAct.nonStriker ? tile("endComingIn", "nonStriker", `<span class="role">Non-striker</span><span class="n">${name(sAct.nonStriker)}</span>`, d.endComingIn === "nonStriker").replace('class="', 'class="end-tile ') : ""}
        </div>
        <div class="section-label">Run out at which end?</div>
        <div class="end-picker">
          ${tile("outEnd", "striker", `<span class="role">Striker's end</span><span class="n">Keeper's end</span>`, outAt === "striker").replace('class="', 'class="end-tile ')}
          ${tile("outEnd", "nonStriker", `<span class="role">Non-striker's end</span><span class="n">Bowler's end</span>`, outAt === "nonStriker").replace('class="', 'class="end-tile ')}
        </div>
        <div class="section-label">Runs completed${d.extra ? ` (on top of the ${d.extra === "wide" ? "wide" : "no-ball"})` : ""}</div>
        ${runPad(0, 3)}
      ` : ""}
      ${needsFielder ? `
        <div class="fielder-box">
          <div class="fielder-box-head"><label for="ball-edit-fielder">${d.wicketType === "stumped" ? "KEEPER" : "FIELDER"}</label></div>
          ${renderNameCombo("", `id="ball-edit-fielder" name="fielder" maxlength="24" placeholder="Search, or type a new name" value="${escapeHtml(d.fielder || "")}"`, fielderPool, { strictTeam: inn.bowlingTeam })}
        </div>` : ""}
    `}`;
  /* Who faced it (the two batters recorded at the crease) and who bowled its
     over (this innings' other bowlers who could have, or someone else). */
  const playersForm = (() => {
    if (be.mode !== "edit" || m.anonymous) return "";
    const faced = act.striker && act.nonStriker ? `
      <div class="section-label">Who faced it?</div>
      <div class="end-picker faced-picker">
        ${tile("faced", "striker", `<span class="role">As recorded</span><span class="n">${name(act.striker)}</span>`, d.faced !== "nonStriker").replace('class="', 'class="end-tile ')}
        ${tile("faced", "nonStriker", `<span class="role">Other end</span><span class="n">${name(act.nonStriker)}</span>`, d.faced === "nonStriker").replace('class="', 'class="end-tile ')}
      </div>` : "";
    const sp = !overBowlerLocked(m, be.inn, be.seq) ? ballSpell(inn, be.seq) : null;
    if (!sp) return faced;
    const ok = n => !isUnnamedPlayer(n) && !overBowlerError(m, be.inn, be.seq, n);
    const others = inn.bowling.order.filter(n => n !== sp.name && ok(n));
    const pool = pickCandidates(m, pickPoolAll(inn.bowlingTeam), "fielder", inn).filter(n => ok(n) && !inn.bowling.order.some(x => x.toLowerCase() === n.toLowerCase()));
    const on = d.bowlerOther ? null : d.bowler || sp.name;
    return `${faced}
      <div class="section-label">Over ${sp.spell.number} bowled by</div>
      <div class="ball-edit-kinds bowler-choices">
        ${[sp.name, ...others].map(n => tile("bowler", n, name(n), on === n)).join("")}
        ${tile("bowlerOther", "1", "Someone else", d.bowlerOther)}
      </div>
      ${d.bowlerOther ? `
        <div class="fielder-box">
          <div class="fielder-box-head"><label for="ball-edit-bowler">BOWLER</label></div>
          ${renderNameCombo("", `id="ball-edit-bowler" name="bowlerName" maxlength="24" placeholder="Search players" value="${escapeHtml(d.bowlerTyped || "")}"`, pool)}
        </div>` : ""}`;
  })();
  const removal = !choices ? "" : `
    ${choices.ask ? `
      <div class="ball-edit-need">
        <div class="section-label"><span class="chip unknown">?</span> Was a ball missed instead?</div>
        <p class="hint">Removing a legal ball moves every later ball up a place; adding the missed one keeps the overs in line.</p>
        <div class="ball-edit-kinds fill-choices">
          ${fillTile("", "Just remove it", choices.blocked ? "Not possible here" : "Later balls move up", !!choices.blocked)}
          ${fillTile("over", `Add one at the end of over ${choices.overNumber}`, "Same bowler, same over")}
          ${choices.sameEnd ? "" : fillTile("end", "Add one at the end of the innings", `After ball ${escapeHtml(choices.endLabel)}`)}
        </div>
        ${choices.blocked ? `<p class="hint">${escapeHtml(choices.blocked)}</p>` : ""}
      </div>` : ""}
    ${be.fill ? ballForm : ""}`;
  const who = be.mode === "add"
    ? `New ball ${be.where} <span class="chip">${escapeHtml(orig.display)}</span> (${escapeHtml(be.label)})${!m.anonymous && sAct.bowler ? ` · ${name(sAct.bowler)} to ${name(sAct.striker)}` : ""}`
    : `${m.anonymous ? "" : `${name(act.bowler)} to ${name(act.striker)} · `}recorded as ${ballChipHtml(orig)}`;
  // The sheet's own buttons stick to its bottom (.sheet-actions); adding or
  // removing a ball is a switch of mode, so it scrolls with the form.
  const back = be.base === "edit"
    ? `<button type="button" data-action="ball-edit-mode" data-value="edit" class="ghost">Back</button>`
    : `<button type="button" data-action="close-ball-edit" class="ghost">Cancel</button>`;
  const modes = be.mode === "edit" ? `
      <div class="ball-edit-add-row">
        <button type="button" data-action="ball-edit-mode" data-value="add-before" class="ghost small">+ Ball before</button>
        <button type="button" data-action="ball-edit-mode" data-value="add-after" class="ghost small">+ Ball after</button>
        <button type="button" data-action="ball-edit-mode" data-value="remove" class="ghost small danger-text">Remove</button>
      </div>` : "";
  const actions = `
      <div class="sheet-actions">${back}<button type="submit" class="primary">${be.need ? "Continue" : be.mode === "edit" ? "Review change" : be.mode === "add" ? "Review new ball" : "Review removal"}</button></div>`;
  return `
    <div class="modal-backdrop">
      <div class="modal ball-edit-modal" data-keep-scroll="ball-edit" role="dialog" aria-modal="true" aria-label="${escapeHtml(ballEditTitle(be))}">
        <div class="wicket-modal-head">
          <h2>${escapeHtml(ballEditTitle(be))}</h2>
          <button type="button" data-action="close-ball-edit" class="sheet-close" aria-label="Close">✕</button>
        </div>
        <p class="ball-edit-who">${who}${fh && ballEditHasDraft(be) ? ` <span class="freehit-badge">FREE HIT</span>` : ""}</p>
        ${renderBallEditContext(m, be)}
        <form id="ball-edit-form" data-nav-ignore>
          ${be.mode === "remove" ? removal : ballForm}
          ${playersForm}
          ${be.need ? `
            <div class="ball-edit-need">
              <div class="section-label"><span class="chip unknown">?</span> ${be.need.kind === "batter"
                ? `Who came in${be.need.out ? ` after ${name(be.need.out)} was out` : ""}?`
                : `Who bowled the over from ball ${escapeHtml(be.need.label)}?`}</div>
              <p class="hint">${be.need.kind === "batter"
                ? `With this change there's one more wicket, so someone else faced ball ${escapeHtml(be.need.label)}.`
                : "With this change the over ends at a different ball, so the next over starts earlier."}</p>
              ${renderNameCombo("", `name="newName" maxlength="24" placeholder="Search or type a player" required`, needPool)}
            </div>` : ""}
          ${modes}
          <div class="form-error">${be.error ? escapeHtml(be.error) : ""}</div>
          ${actions}
        </form>
      </div>
    </div>`;
}

/* --- set the final score by hand ---
   For a scorer who'd rather not fix the score ball by ball: one sheet with
   each innings' runs, wickets and overs (a chase not started yet can be
   filled in too). ui.scoreSet = { error }. A finished innings counts only if
   its numbers changed; one still in progress ends at what's entered, unless
   "carry on scoring" is ticked (then it's left alone -- Catch up the score
   is the way to carry on from a new score). setScoresByHand (ENGINE) does
   the work on a copy, the shared confirmation shows old -> new, and it's
   swapped in like a ball edit (snapshot first, archive replaced in place). */
function openScoreSet(){
  if (!ballEditAllowed(state.match)) return;
  ui.matchMenu = null;
  ui.scoreSet = { error: null };
  render();
}
function closeScoreSet(){
  ui.scoreSet = null;
  render();
}

function readScoreSetForm(m, form){
  const fd = new FormData(form);
  const bpo = m.ballsPerOver || m.innings[0].ballsPerOver;
  const scores = [];
  for (let i = 0; i < 2; i++){
    const inn = m.innings[i];
    const raw = k => String(fd.get(`${k}${i}`) || "").trim();
    if (m.forfeited && !inningsBegun(inn)){ scores.push(null); continue; }
    if (!inn && !raw("runs") && !raw("wkts") && !raw("overs")){ scores.push(null); continue; }
    if (inn && !inn.complete && !m.forfeited && fd.get(`goon${i}`)){
      const same = raw("runs") === String(inn.runs) && raw("wkts") === String(inn.wickets) && parseOversInput(raw("overs"), bpo) === inn.legalBalls;
      if (!same) return { error: `To carry on scoring ${teamName(m, inn.battingTeam)}'s innings from a new score, use ⋯ Match options → Catch up the score.` };
      scores.push(null); continue;
    }
    const num = v => /^\d+$/.test(v) ? parseInt(v, 10) : NaN;
    const s = { runs: num(raw("runs")), wickets: num(raw("wkts")), balls: parseOversInput(raw("overs"), bpo) };
    if (s.balls === null) s.balls = NaN;
    // (an innings a forfeit cut short is left as it is too, when its score is)
    const same = inn && (inn.complete || m.forfeited) && s.runs === inn.runs && s.wickets === inn.wickets && s.balls === inn.legalBalls;
    scores.push(same ? null : s);
  }
  return { scores };
}

function scoreSetSave(){
  const m = state.match;
  const form = document.getElementById("score-set-form");
  if (!ui.scoreSet || !ballEditAllowed(m) || !form) return;
  const r = readScoreSetForm(m, form);
  const res = r.error ? r : setScoresByHand(m, r.scores);
  if (res.error){ ui.scoreSet.error = res.error; render(); return; }
  const nm = res.match;
  const lines = scoreChangeLines(m, nm);
  const result = nm.result && nm.result !== m.result ? `<li>Result: <b>${escapeHtml(nm.result)}</b></li>` : "";
  const status = !nm.result && nm.status !== m.status
    ? `<li>${nm.status === "innings_break" ? "Innings break: the chase is next." : "Scoring carries on."}</li>` : "";
  askConfirm({
    title: "Set the score?", icon: "✎", tone: "primary",
    body: `
      ${lines || result || status ? `<ul class="ball-edit-notes">${lines}${result}${status}</ul>` : `<p>The score stays the same.</p>`}
      ${res.notes.length ? `<ul class="ball-edit-notes">${res.notes.map(t => `<li>${escapeHtml(t)}</li>`).join("")}</ul>` : ""}
      ${nm.caughtUp && !m.caughtUp ? `<p class="hint">Runs and wickets set by hand aren't credited to any player: player stats and MVP keep only what each player was credited with (team totals and standings count the new score). The balls already scored can still be fixed one by one afterwards: the score you set stays, and what they don't cover shrinks as they add up.</p>` : ""}
      <p class="hint">Undo brings the old score back.</p>`,
    confirmLabel: "Set score",
    onConfirm: () => { applyBallEdit(m, nm); }
  });
}

function renderScoreSetModal(m){
  const ss = ui.scoreSet;
  const i0 = m.innings[0];
  const bpo = m.ballsPerOver || i0.ballsPerOver;
  const rows = [0, 1].map(i => {
    const inn = m.innings[i];
    const team = teamName(m, i === 0 ? i0.battingTeam : i0.bowlingTeam);
    const val = (v) => inn ? `value="${v}"` : "";
    const status = !inn ? "Yet to bat" : inn.complete ? "Innings over" : m.forfeited ? "At the forfeit" : "Batting now";
    // A forfeited match: the side that never batted has no score to set.
    if (m.forfeited && !inningsBegun(inn)) return `
      <fieldset class="score-set-inn">
        <legend><b>${escapeHtml(team)}</b> <span class="hint">Didn't bat: the match was forfeited first</span></legend>
      </fieldset>`;
    return `
      <fieldset class="score-set-inn">
        <legend><b>${escapeHtml(team)}</b> <span class="hint">${status}${inn ? ` · now <span class="n">${inningsScoreText(inn)}</span>` : ""}${i === 1 && inn && inn.target != null ? ` · target ${inn.target}` : ""}</span></legend>
        <div class="score-set-fields">
          <label>Runs<input name="runs${i}" inputmode="numeric" pattern="[0-9]*" maxlength="4" ${val(inn ? inn.runs : "")}></label>
          <label>Wickets<input name="wkts${i}" inputmode="numeric" pattern="[0-9]*" maxlength="2" ${val(inn ? inn.wickets : "")}></label>
          <label>Overs<input name="overs${i}" inputmode="decimal" maxlength="5" placeholder="19.4" ${val(inn ? oversDisplay(inn.legalBalls || 0, bpo) : "")}></label>
        </div>
        ${inn && !inn.complete && !m.forfeited ? `<label class="check-row"><input type="checkbox" name="goon${i}"> Not over yet: carry on scoring this innings</label>` : ""}
        ${!inn ? `<p class="hint">Leave blank if they haven't batted yet.</p>` : ""}
      </fieldset>`;
  }).join("");
  return `
    <div class="modal-backdrop">
      <div class="modal score-set-modal" data-keep-scroll="score-set" role="dialog" aria-modal="true" aria-label="Set the final score">
        <div class="wicket-modal-head">
          <h2>Set the final score</h2>
          <button type="button" data-action="close-score-set" class="sheet-close" aria-label="Close">✕</button>
        </div>
        ${m.oversLimit != null ? `<p class="hint">Overs out of ${m.oversLimit}.</p>` : ""}
        ${m.forfeited ? `<p class="hint">Forfeited: each score is where that innings stood when the match stopped.</p>` : ""}
        <form id="score-set-form" data-nav-ignore>
          ${rows}
          <div class="form-error">${ss.error ? escapeHtml(ss.error) : ""}</div>
          <button type="submit" class="primary" style="width:100%;">Review</button>
        </form>
        <button type="button" data-action="close-score-set" class="ghost" style="width:100%;margin-top:6px;">Cancel</button>
      </div>
    </div>`;
}
