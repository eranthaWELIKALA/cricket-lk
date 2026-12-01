-- 027: deleting a tournament that has matches is guarded.
--
-- 026 lets a club admin delete a tournament with its teams and every match in
-- it (into Recently deleted for 7 days). That takes a whole competition off
-- the standings and everyone's stats, so when the tournament has matches the
-- server now also wants:
--   * _expected_matches: how many matches the admin was shown. It must equal
--     the count in the cloud right now, so a stale screen (a match synced from
--     another phone since it was opened) or a call that skips the app's sheet
--     can't take more than the admin saw. Missing -> refused ("update the
--     app": the version before this sends no count).
--   * a reason (the other admins see it in Recently deleted).
-- An empty tournament needs neither, exactly as before, so an app that calls
-- delete_club_tournament(_tournament_id) or (_tournament_id, _reason) still
-- deletes an empty one. Everything else is 026's function unchanged.
--
-- The app's sheet asks for the same: the tournament's name typed (not just
-- "delete"), a reason, and it lists the matches that go.
--
-- Requires 026. Adds a parameter, so 026's version is dropped first (two
-- versions side by side would make a call ambiguous). Run once in the
-- Supabase SQL editor; safe to run again. Don't run 026 again after this
-- one: it would put back the unguarded version beside this one.

drop function if exists public.delete_club_tournament(uuid, text);
create or replace function public.delete_club_tournament(_tournament_id uuid, _reason text default null, _expected_matches integer default null)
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
  n integer;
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
  select count(*) into n from public.matches where tournament_id = t.id;
  -- 027's guard: only when matches go with it.
  if n > 0 then
    if _expected_matches is null then
      raise exception 'This tournament has % match%. Reload the app to delete it with its matches.',
        n, case when n = 1 then '' else 'es' end using errcode = 'P0001';
    end if;
    if _expected_matches <> n then
      raise exception 'It has % match% now, not %: one was added or removed since you opened it. Open it again and check before deleting.',
        n, case when n = 1 then '' else 'es' end, _expected_matches using errcode = 'P0001';
    end if;
    if _why is null then
      raise exception 'Give a reason to delete a tournament that has matches.' using errcode = 'P0001';
    end if;
  end if;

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

revoke all on function public.delete_club_tournament(uuid, text, integer) from public, anon;
grant execute on function public.delete_club_tournament(uuid, text, integer) to authenticated;
