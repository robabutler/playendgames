-- playendgames+ v3.8 – changes since 20261204_v3.6_favourites_limit.sql
--
-- To run once in the live project (playendgames-live): Supabase → SQL Editor → New query →
-- paste this file → Run. It only adds things, so v3.7 and the live site keep working.
-- Also the record, for setting up a new project the same way.
--
-- - positions.set_by_name: the first name shown as "Set up by …" under today's position on the
--   start screen. Filled in by convert_to_daily from the player's first name at the moment
--   their position becomes a daily one (a copy, so it doesn't change if they change their name
--   later, and no one can look up anyone's profile). Blank = no "Set up by" line. It can also
--   be typed in by hand for positions added in the Table Editor (e.g. "Rob").
-- - is_mine(positions): true when the signed-in player set up the position. The page asks for
--   is_mine instead of created_by, so it never needs another player's account ID.
-- - Deleting an account clears set_by_name from that player's positions (positions_forget_set_by).
-- - Players can edit the title of positions they set up (already allowed since v3.3, with the
--   "Creators can edit their own positions" policy); a blank title is made from the pieces.


/* ---------- "Set up by" name for daily positions ---------- */
alter table public.positions add column set_by_name text
  check (set_by_name is null or char_length(set_by_name) between 1 and 40);

create or replace function public.convert_to_daily(u_id text)
returns text
language plpgsql
set search_path = ''
as $$
declare
  d_id text;
begin
  if u_id !~ '^U[0-9]{7}$' then
    raise exception 'Not a user position ID: %', u_id;
  end if;
  insert into public.positions
    (id, fen, difficulty, title, start_eval, notes, source, created_by, based_on, set_by_name)
  select 'D' || substr(p.id, 2), p.fen, p.difficulty, p.title,
         p.start_eval, p.notes, p.source, p.created_by, p.id,
         nullif(btrim((select pr.first_name from public.profiles pr where pr.id = p.created_by)), '')
  from public.positions p
  where p.id = u_id
  returning id into d_id;
  if d_id is null then
    raise exception 'Position % not found', u_id;
  end if;
  return d_id;
end;
$$;
revoke execute on function public.convert_to_daily(text) from public, anon, authenticated;


/* ---------- is_mine: did the signed-in player set this position up? ---------- */
create function public.is_mine(p public.positions) returns boolean
language sql stable set search_path = '' as $$
  select p.created_by is not null and p.created_by = (select auth.uid())
$$;
revoke execute on function public.is_mine(public.positions) from public, anon;
grant execute on function public.is_mine(public.positions) to authenticated;


/* ---------- deleted accounts: forget the "Set up by" name too ---------- */
-- Deleting an account sets positions.created_by to null (foreign key ON DELETE SET NULL). When
-- that happens, the copied first name goes as well, as the privacy policy says.
create function private.positions_forget_set_by() returns trigger
language plpgsql set search_path = '' as $$
begin
  if old.created_by is not null and new.created_by is null then new.set_by_name := null; end if;
  return new;
end;
$$;
revoke execute on function private.positions_forget_set_by() from public, anon, authenticated;
create trigger positions_forget_set_by before update of created_by on public.positions
  for each row execute function private.positions_forget_set_by();
