-- 026: Recently deleted -- a club admin can delete a club match or a club
-- tournament, and any admin of that club can restore it for 7 days.
--
-- Before this, a club admin could delete only an empty tournament (024), and
-- only a platform admin could delete a match (the admin portal, 011). Now:
--   * delete_club_match(match, reason): an owner/admin of the match's club
--     moves the match into the club's Recently deleted (club_trash).
--   * delete_club_tournament(tournament, reason) (024's function, redefined):
--     the tournament, its saved teams (012) AND every match in it move into
--     Recently deleted as one item. It no longer has to be empty.
--   * club_trash_list(club): what an admin sees on the club's Admins screen.
--   * restore_club_trash(id): puts every row of an item back as it was.
--   * After 7 days an item is purged for good (_purge_club_trash: run at the
--     start of every call above, and by pg_cron if you schedule it, below).
--
-- How the rest of the app sees it:
--   * A deleted match leaves `matches`, so 015's trigger records its id in
--     deleted_matches. Phones then drop it from their archive (they keep a
--     copy of their own for 8 days, so a restore brings back its ball-by-ball
--     log). Restoring removes that id again.
--   * A match upload that arrives while the match is in Recently deleted (an
--     edit synced late) replaces the copy kept there, so a restore brings back
--     the newest. A new match for a tournament in Recently deleted (scored on
--     a phone that hadn't heard) joins that tournament's item and is restored
--     with it. Both only for a member of that club uploading as themselves,
--     the same rule as the insert policy (002), which a skipped insert never
--     reaches.
--   * club_trash has RLS on and no policies: only these functions read or
--     write it. Rows go with their club (on delete cascade).
--   * admin_audit_log (011) gets trash / restore / purge entries with ids,
--     counts and the reason, not the rows: after 7 days the data really is
--     gone (apart from the weekly database backups).
--
-- Requires 002/003 (clubs, matches, tournaments), 011 (admin_log), 012
-- (tournament_teams) and 015 (deleted_matches). Replaces 024's function (its
-- return type changes, so it is dropped and created again; an app not yet
-- updated still calls it the old way and gets the new behaviour).
-- Run once in the Supabase SQL editor, after a backup; safe to run again --
-- but not after 027, which guards delete_club_tournament (running this again
-- would put the unguarded version back beside it).
--
-- Optional, if the project has pg_cron (Database -> Extensions): purge every
-- night even when nobody opens a club.
--   select cron.schedule('purge-club-trash', '17 3 * * *', 'select public._purge_club_trash()');

create table if not exists public.club_trash (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references public.clubs(id) on delete cascade,
  kind text not null check (kind in ('match', 'tournament')),
  item_id text not null,                       -- matches.id, or tournaments.id as text
  summary jsonb not null default '{}'::jsonb,  -- what the list shows (names, result, counts)
  payload jsonb not null,                      -- the rows to put back
  reason text check (reason is null or char_length(reason) <= 200),
  deleted_by uuid references auth.users(id) on delete set null,
  deleted_at timestamptz not null default now(),
  purge_after timestamptz not null default now() + interval '7 days'
);
create unique index if not exists club_trash_item_uniq on public.club_trash (kind, item_id);
create index if not exists club_trash_club_idx on public.club_trash (club_id, deleted_at desc);
create index if not exists club_trash_purge_idx on public.club_trash (purge_after);

alter table public.club_trash enable row level security;
-- No policies: read and written only by the SECURITY DEFINER functions below.

-- ------------------------------------------------------------- helpers

-- An owner/admin of the club (every member is one today, 002; a player who
-- only plays for the club, 020, is not).
create or replace function public._club_admin(_club_id uuid)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select exists (
    select 1 from public.club_members
    where club_id = _club_id and user_id = auth.uid() and role in ('owner', 'admin')
  );
$$;

create or replace function public._trash_reason(_reason text)
returns text
language plpgsql
immutable
as $$
declare
  _why text := nullif(btrim(coalesce(_reason, '')), '');
begin
  if _why is not null and char_length(_why) > 200 then
    raise exception 'Keep the reason to 200 characters.' using errcode = '22001';
  end if;
  return _why;
end;
$$;

-- Everything purged is gone for good; the ids stay in deleted_matches (015),
-- so a stale upload still can't bring a match back.
create or replace function public._purge_club_trash()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  r record;
  n integer := 0;
begin
  for r in delete from public.club_trash where purge_after <= now()
           returning id, club_id, kind, item_id, summary loop
    n := n + 1;
    perform public.admin_log('trash_purged', r.kind, r.item_id,
      jsonb_build_object('club_id', r.club_id, 'trash_id', r.id, 'summary', r.summary));
  end loop;
  return n;
end;
$$;

-- A match row as it goes back in: an account deleted since (the scorer's)
-- or an opponent club deleted since would fail their foreign keys.
create or replace function public._restore_match_row(_r jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  _row jsonb := _r;
begin
  if not exists (select 1 from auth.users where id = (_row ->> 'created_by')::uuid) then
    _row := jsonb_set(_row, '{created_by}', to_jsonb(auth.uid()));
  end if;
  if (_row ->> 'opponent_club_id') is not null
     and not exists (select 1 from public.clubs where id = (_row ->> 'opponent_club_id')::uuid) then
    _row := jsonb_set(_row, '{opponent_club_id}', 'null'::jsonb);
  end if;
  delete from public.deleted_matches where id = _row ->> 'id';
  insert into public.matches
    select * from jsonb_populate_record(null::public.matches, _row)
  on conflict (id) do nothing;
end;
$$;

-- ------------------------------------------------------------- uploads

-- 015's function, redefined: a deleted match still can't come back by an
-- upload, but while it is in Recently deleted the upload is kept there.
create or replace function public.matches_block_deleted()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  _row jsonb;
  -- The insert policy's rule (002). A BEFORE trigger that skips the insert
  -- runs before RLS would check it, so it is checked here.
  _may boolean := new.created_by = auth.uid() and public.is_club_member(new.club_id);
begin
  if exists (select 1 from public.deleted_matches where id = new.id) then
    if _may then
      -- The upload is an upsert, which never sets created_at: keep the kept one.
      _row := to_jsonb(new);
      update public.club_trash
        set payload = jsonb_set(payload, '{match}', _row || jsonb_build_object('created_at', payload #> '{match,created_at}'))
        where kind = 'match' and item_id = new.id and club_id = new.club_id;
      update public.club_trash set payload = jsonb_set(payload, '{matches}', (
          select coalesce(jsonb_agg(case when e ->> 'id' = new.id
                                         then _row || jsonb_build_object('created_at', e -> 'created_at') else e end), '[]'::jsonb)
          from jsonb_array_elements(payload -> 'matches') e))
        where kind = 'tournament' and club_id = new.club_id
          and payload -> 'matches' @> jsonb_build_array(jsonb_build_object('id', new.id));
    end if;
    return null;
  end if;
  if _may and new.tournament_id is not null
     and not exists (select 1 from public.tournaments where id = new.tournament_id) then
    update public.club_trash
      set payload = jsonb_set(payload, '{matches}', coalesce(payload -> 'matches', '[]'::jsonb) || jsonb_build_array(to_jsonb(new))),
          summary = jsonb_set(summary, '{matches}', to_jsonb(coalesce(jsonb_array_length(payload -> 'matches'), 0) + 1))
      where kind = 'tournament' and item_id = new.tournament_id::text and club_id = new.club_id;
    if found then
      insert into public.deleted_matches (id, club_id) values (new.id, new.club_id)
      on conflict (id) do nothing;
      return null;
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.matches_block_deleted() from public;

-- ------------------------------------------------------------- delete

create or replace function public.delete_club_match(_match_id text, _reason text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  m public.matches;
  _why text := public._trash_reason(_reason);
  _trash uuid;
  _club uuid;
begin
  perform public._purge_club_trash();
  select * into m from public.matches where id = _match_id for update;
  if not found then
    -- Already deleted (a retry after a lost response): say so to its admins.
    select id, club_id into _trash, _club from public.club_trash where kind = 'match' and item_id = _match_id;
    if found and public._club_admin(_club) then
      return jsonb_build_object('status', 'deleted', 'trashId', _trash);
    end if;
    return jsonb_build_object('status', 'not_found');
  end if;
  if not public._club_admin(m.club_id) then
    raise exception 'Only an admin of this club can delete its matches.' using errcode = '42501';
  end if;

  insert into public.club_trash (club_id, kind, item_id, summary, payload, reason, deleted_by)
  values (m.club_id, 'match', m.id,
    jsonb_strip_nulls(jsonb_build_object(
      'teamA', m.data ->> 'teamA', 'teamB', m.data ->> 'teamB', 'result', m.data ->> 'result',
      'completedAt', m.data -> 'completedAt', 'playedAt', m.played_at,
      'tournamentId', m.tournament_id,
      'tournamentName', (select name from public.tournaments where id = m.tournament_id))),
    jsonb_build_object('match', to_jsonb(m)), _why, auth.uid())
  returning id into _trash;

  delete from public.matches where id = m.id;   -- 015 records its id
  perform public.admin_log('match_trash', 'match', m.id,
    jsonb_build_object('club_id', m.club_id, 'trash_id', _trash, 'reason', _why));
  return jsonb_build_object('status', 'deleted', 'trashId', _trash);
end;
$$;

drop function if exists public.delete_club_tournament(uuid);
create or replace function public.delete_club_tournament(_tournament_id uuid, _reason text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  t public.tournaments;
  _why text := public._trash_reason(_reason);
  _trash uuid;
  _club uuid;
  _teams jsonb;
  _matches jsonb;
  _ids jsonb;
begin
  perform public._purge_club_trash();
  select * into t from public.tournaments where id = _tournament_id for update;
  if not found then
    select id, club_id into _trash, _club from public.club_trash where kind = 'tournament' and item_id = _tournament_id::text;
    if found and public._club_admin(_club) then
      return jsonb_build_object('status', 'deleted', 'trashId', _trash,
        'matchIds', (select coalesce(jsonb_agg(e -> 'id'), '[]'::jsonb)
                     from public.club_trash x, jsonb_array_elements(x.payload -> 'matches') e where x.id = _trash));
    end if;
    return jsonb_build_object('status', 'not_found');
  end if;
  if not public._club_admin(t.organizer_club_id) then
    raise exception 'Only an admin of this club can delete its tournaments.' using errcode = '42501';
  end if;

  perform 1 from public.matches where tournament_id = t.id for update;
  select coalesce(jsonb_agg(to_jsonb(m) order by m.played_at, m.id), '[]'::jsonb),
         coalesce(jsonb_agg(to_jsonb(m.id) order by m.played_at, m.id), '[]'::jsonb)
    into _matches, _ids
    from public.matches m where m.tournament_id = t.id;
  select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at), '[]'::jsonb) into _teams
    from public.tournament_teams x where x.tournament_id = t.id;

  insert into public.club_trash (club_id, kind, item_id, summary, payload, reason, deleted_by)
  values (t.organizer_club_id, 'tournament', t.id::text,
    jsonb_build_object('name', t.name, 'matches', jsonb_array_length(_matches),
                       'teams', jsonb_array_length(_teams), 'createdAt', t.created_at),
    jsonb_build_object('tournament', to_jsonb(t), 'teams', _teams, 'matches', _matches),
    _why, auth.uid())
  returning id into _trash;

  delete from public.matches where tournament_id = t.id;   -- 015 records their ids
  delete from public.tournaments where id = t.id;          -- its tournament_teams go with it
  perform public.admin_log('tournament_trash', 'tournament', t.id::text,
    jsonb_build_object('club_id', t.organizer_club_id, 'trash_id', _trash, 'reason', _why,
                       'name', t.name, 'matches', _ids, 'teams', jsonb_array_length(_teams)));
  return jsonb_build_object('status', 'deleted', 'trashId', _trash, 'matchIds', _ids);
end;
$$;

-- ------------------------------------------------------------- list & restore

create or replace function public.club_trash_list(_club_id uuid)
returns table (id uuid, kind text, item_id text, summary jsonb, reason text,
               deleted_by uuid, deleted_by_name text, deleted_at timestamptz, purge_after timestamptz)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
begin
  perform public._purge_club_trash();
  if not public._club_admin(_club_id) then return; end if;
  return query
    select t.id, t.kind, t.item_id, t.summary, t.reason, t.deleted_by, p.display_name, t.deleted_at, t.purge_after
    from public.club_trash t left join public.profiles p on p.id = t.deleted_by
    where t.club_id = _club_id
    order by t.deleted_at desc;
end;
$$;

create or replace function public.restore_club_trash(_trash_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  t public.club_trash;
  r jsonb;
  _tname text;
  _ids jsonb := '[]'::jsonb;
begin
  perform public._purge_club_trash();
  select * into t from public.club_trash where id = _trash_id for update;
  if not found then return jsonb_build_object('status', 'not_found'); end if;
  if not public._club_admin(t.club_id) then
    raise exception 'Only an admin of this club can restore what was deleted.' using errcode = '42501';
  end if;

  if t.kind = 'match' then
    r := t.payload -> 'match';
    if (r ->> 'tournament_id') is not null
       and not exists (select 1 from public.tournaments where id = (r ->> 'tournament_id')::uuid) then
      select summary ->> 'name' into _tname from public.club_trash
        where kind = 'tournament' and item_id = r ->> 'tournament_id';
      if found then
        raise exception 'Its tournament, %, is in Recently deleted too. Restore that first.', _tname using errcode = 'P0001';
      end if;
      -- The tournament is gone for good: the match comes back as a club match.
      r := jsonb_set(r, '{tournament_id}', 'null'::jsonb);
    end if;
    perform public._restore_match_row(r);
    _ids := jsonb_build_array(r ->> 'id');
  else
    r := t.payload -> 'tournament';
    if not exists (select 1 from auth.users where id = (r ->> 'created_by')::uuid) then
      r := jsonb_set(r, '{created_by}', to_jsonb(auth.uid()));
    end if;
    insert into public.tournaments
      select * from jsonb_populate_record(null::public.tournaments, r)
    on conflict (id) do nothing;
    insert into public.tournament_teams
      select * from jsonb_populate_recordset(null::public.tournament_teams, (
        select coalesce(jsonb_agg(case when exists (select 1 from auth.users u where u.id = (e ->> 'created_by')::uuid)
                                       then e else jsonb_set(e, '{created_by}', to_jsonb(auth.uid())) end), '[]'::jsonb)
        from jsonb_array_elements(coalesce(t.payload -> 'teams', '[]'::jsonb)) e))
    on conflict do nothing;
    for r in select e from jsonb_array_elements(coalesce(t.payload -> 'matches', '[]'::jsonb)) e loop
      perform public._restore_match_row(r);
      _ids := _ids || jsonb_build_array(r ->> 'id');
    end loop;
  end if;

  delete from public.club_trash where id = t.id;
  perform public.admin_log('trash_restored', t.kind, t.item_id,
    jsonb_build_object('club_id', t.club_id, 'trash_id', t.id, 'matches', _ids));
  return jsonb_build_object('status', 'restored', 'kind', t.kind, 'itemId', t.item_id, 'matchIds', _ids);
end;
$$;

-- ------------------------------------------------------------- grants
-- Supabase grants new functions to anon/authenticated by default: the
-- internal ones are revoked, the four the app calls go to signed-in users.
revoke all on function public._club_admin(uuid) from public, anon, authenticated;
revoke all on function public._trash_reason(text) from public, anon, authenticated;
revoke all on function public._purge_club_trash() from public, anon, authenticated;
revoke all on function public._restore_match_row(jsonb) from public, anon, authenticated;
revoke all on function public.delete_club_match(text, text) from public, anon;
revoke all on function public.delete_club_tournament(uuid, text) from public, anon;
revoke all on function public.club_trash_list(uuid) from public, anon;
revoke all on function public.restore_club_trash(uuid) from public, anon;
grant execute on function public.delete_club_match(text, text) to authenticated;
grant execute on function public.delete_club_tournament(uuid, text) to authenticated;
grant execute on function public.club_trash_list(uuid) to authenticated;
grant execute on function public.restore_club_trash(uuid) to authenticated;
