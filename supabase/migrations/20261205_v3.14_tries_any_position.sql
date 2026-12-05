-- playendgames+ v3.14 – changes since 20261205_v3.13_admin_save.sql
--
-- Applied to the live project (playendgames-live) on 5 Dec 2026 through the Supabase
-- connector. This file is the record, for setting up a new project the same way.
--
-- Tries at any position with a code are saved (from v3.14), not just today's daily one:
-- favourites (U and D codes) too. Each row is still one player, day, position and opponent
-- strength; "day" is the day it was played (for today's position, its daily date).
-- - results.position_id now just has to be a position. Before, (day, position_id) had to be
--   a daily position on that day, which only allowed today's.
-- - record_play: keeps the streak going for a game at a position with no code (one set up
--   on the board and not favourited), which has no row in results. record_try already
--   updates the streak for every saved try.

alter table public.results drop constraint results_daily_position_fkey;
alter table public.results add constraint results_position_id_fkey
  foreign key (position_id) references public.positions(id);
create index if not exists results_position_id_idx on public.results (position_id);

create function public.record_play(p_day date)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user  uuid := auth.uid();
  v_today date := (now() at time zone 'utc')::date;
  n integer;
begin
  if v_user is null then
    raise exception 'Not signed in';
  end if;
  if p_day is null or p_day not between v_today - 1 and v_today + 1 then
    raise exception 'That day can''t be saved';
  end if;
  update public.profiles set
    streak          = case when streak_last_day = p_day - 1 then streak + 1 else 1 end,
    streak_last_day = p_day
  where id = v_user
    and (streak_last_day is null or streak_last_day < p_day);
  select streak into n from public.profiles where id = v_user;
  return n;
end;
$$;
revoke execute on function public.record_play(date) from public, anon;
grant execute on function public.record_play(date) to authenticated;
