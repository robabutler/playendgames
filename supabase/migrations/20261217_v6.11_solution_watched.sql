-- playendgames+ v6.11 – watching today's solution costs 10 +score (v6.11 list item 1)
--
-- 1. results.solution_watched: the player watched the solution of that day's position. Never cleared
--    during the day. Every later try at the position that day scores 10 less (worked out in the app,
--    like the tip's 5). The rating isn't touched: only the day's first try counts towards it.
-- 2. record_try gets p_solution_watched (default false), kept like tip_opened.
-- 3. mark_solution_watched(p_day, p_position_id): sets the flag on the player's rows for that day as
--    soon as the solution is watched, so it follows the player to any device. Only on today's (or
--    yesterday's / tomorrow's, for time zones) rows, only the player's own.
--
-- Only adds things: live v6.10 keeps working (record_try keeps every parameter it had; the new one
-- has a default), and v6.11 works before this is applied (it leaves the new parts out).

-- 1. solution_watched ----------------------------------------------------------------------------
alter table public.results add column if not exists solution_watched boolean not null default false;

-- 2. record_try ----------------------------------------------------------------------------------
do $$
declare
  d text := pg_get_functiondef('public.record_try(date, text, text, text, numeric, numeric, integer, integer, integer, boolean, integer, integer, jsonb, boolean, boolean)'::regprocedure);
  e text := d;
begin
  e := replace(e, 'p_tip_opened boolean DEFAULT false)', 'p_tip_opened boolean DEFAULT false, p_solution_watched boolean DEFAULT false)');
  e := replace(e, 'win_moves_total, win_moves_tries, games, tip_opened)', 'win_moves_total, win_moves_tries, games, tip_opened, solution_watched)');
  e := replace(e, 'coalesce(p_tip_opened, false))', 'coalesce(p_tip_opened, false), coalesce(p_solution_watched, false))');
  e := replace(e, 'tip_opened    = r.tip_opened or excluded.tip_opened,   -- v6.2: never cleared during the day',
                  E'tip_opened    = r.tip_opened or excluded.tip_opened,   -- v6.2: never cleared during the day\n    solution_watched = r.solution_watched or excluded.solution_watched,   -- v6.11: never cleared during the day');
  if e = d or position('p_solution_watched boolean DEFAULT' in e) = 0 or position('tip_opened, solution_watched)' in e) = 0
     or position('coalesce(p_solution_watched, false))' in e) = 0 or position('excluded.solution_watched' in e) = 0 then
    raise exception 'record_try not changed as expected';
  end if;
  execute e;
end $$;
drop function public.record_try(date, text, text, text, numeric, numeric, integer, integer, integer, boolean, integer, integer, jsonb, boolean, boolean);
revoke all on function public.record_try(date, text, text, text, numeric, numeric, integer, integer, integer, boolean, integer, integer, jsonb, boolean, boolean, boolean) from public, anon;
grant execute on function public.record_try(date, text, text, text, numeric, numeric, integer, integer, integer, boolean, integer, integer, jsonb, boolean, boolean, boolean) to authenticated, service_role;

-- 3. mark_solution_watched -----------------------------------------------------------------------
create or replace function public.mark_solution_watched(p_day date, p_position_id text)
returns void language plpgsql security definer set search_path to '' as $$
declare
  v_user  uuid := auth.uid();
  v_today date := (now() at time zone 'utc')::date;
begin
  if v_user is null then
    raise exception 'Not signed in';
  end if;
  if p_day is null or p_day not between v_today - 1 and v_today + 1 then return; end if;
  update public.results
     set solution_watched = true, updated_at = now()
   where user_id = v_user and day = p_day and position_id = p_position_id and not solution_watched;
end;
$$;
revoke all on function public.mark_solution_watched(date, text) from public, anon;
grant execute on function public.mark_solution_watched(date, text) to authenticated, service_role;
