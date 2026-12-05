-- playendgames+ v3.19 – changes since 20261205_v3.17_shared_position.sql
--
-- To be applied to the live project (playendgames-live) through the Supabase connector
-- (waiting for Rob's approval on 5 Dec 2026). This file is the record, for setting up a new
-- project the same way. The v3.19 page works before it is applied: wins are saved without
-- a time and Fastest win shows "–".
--
-- Fastest win (for the position card in My endgames, v3.19):
-- - results.fastest_win_secs: the quickest win in that row (player, day, position, opponent
--   strength), in whole seconds of the player's own thinking time (the game clock, which
--   stops while Black thinks). Empty until a win is saved with a time.
-- - record_try gets one more argument, p_seconds (the time on the clock when the game ended).
--   It defaults to null, so pages from before v3.19 keep working. The old 10-argument
--   version is dropped first, so the database never has to choose between two versions.

alter table public.results
  add column if not exists fastest_win_secs integer check (fastest_win_secs >= 0);

drop function if exists public.record_try(date, text, text, text, numeric, numeric, integer, integer, integer, boolean);

create function public.record_try(
  p_day date,
  p_position_id text,
  p_strength text,
  p_result text,
  p_score numeric,
  p_accuracy numeric default null,
  p_mistakes integer default 0,
  p_blunders integer default 0,
  p_takebacks integer default 0,
  p_resigned boolean default false,
  p_seconds integer default null)
returns public.results
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user  uuid := auth.uid();
  v_today date := (now() at time zone 'utc')::date;
  v_row   public.results;
  v_win   integer;   -- seconds for this try, only if it was a win
begin
  if v_user is null then
    raise exception 'Not signed in';
  end if;
  if p_day is null or p_day not between v_today - 1 and v_today + 1 then
    raise exception 'That day can''t be saved';
  end if;
  if p_resigned then
    p_result := 'loss';
    p_score  := 0;
  end if;
  p_score := coalesce(p_score, 0);
  v_win := case when p_result = 'win' and p_seconds >= 0 then p_seconds end;

  insert into public.results as r
    (user_id, day, position_id, strength, tries, wins, best_result,
     first_score, best_score, first_accuracy, best_accuracy, mistakes, blunders, takebacks,
     fastest_win_secs)
  values
    (v_user, p_day, p_position_id, p_strength, 1, case when p_result = 'win' then 1 else 0 end, p_result,
     p_score, p_score, p_accuracy, p_accuracy,
     coalesce(p_mistakes, 0), coalesce(p_blunders, 0), coalesce(p_takebacks, 0),
     v_win)
  on conflict (user_id, day, position_id, strength) do update set
    tries         = r.tries + 1,
    wins          = r.wins + case when excluded.best_result = 'win' then 1 else 0 end,
    best_result   = case when array_position(array['loss', 'draw', 'win'], excluded.best_result)
                              > array_position(array['loss', 'draw', 'win'], r.best_result)
                         then excluded.best_result else r.best_result end,
    best_score    = greatest(r.best_score, excluded.best_score),
    best_accuracy = case when excluded.best_score > r.best_score then excluded.best_accuracy else r.best_accuracy end,
    mistakes      = case when excluded.best_score > r.best_score then excluded.mistakes      else r.mistakes      end,
    blunders      = case when excluded.best_score > r.best_score then excluded.blunders      else r.blunders      end,
    takebacks     = case when excluded.best_score > r.best_score then excluded.takebacks     else r.takebacks     end,
    fastest_win_secs = case when r.fastest_win_secs is null then excluded.fastest_win_secs
                            when excluded.fastest_win_secs is null then r.fastest_win_secs
                            else least(r.fastest_win_secs, excluded.fastest_win_secs) end,
    updated_at    = now()
  returning * into v_row;

  -- Daily streak: +1 if the last day played was yesterday, otherwise start again at 1
  update public.profiles set
    streak          = case when streak_last_day = p_day - 1 then streak + 1 else 1 end,
    streak_last_day = p_day
  where id = v_user
    and (streak_last_day is null or streak_last_day < p_day);

  return v_row;
end;
$$;

revoke execute on function public.record_try(date, text, text, text, numeric, numeric, integer, integer, integer, boolean, integer)
  from public, anon;
grant execute on function public.record_try(date, text, text, text, numeric, numeric, integer, integer, integer, boolean, integer)
  to authenticated;
