-- playendgames+ v4.9 – daily wins kept on the account, alongside the streak (Rob, 7 December 2026)
-- profiles.daily_wins: how many daily positions the player has won on their day (any strength;
-- a day counts once). Never goes down: like parkrun's milestones, it isn't a streak.
-- profiles.daily_wins_last_day: the last day that counted, so a day is only counted once.
-- record_try adds 1 on the first win of the day at that day's daily position.

alter table public.profiles
  add column if not exists daily_wins integer not null default 0,
  add column if not exists daily_wins_last_day date;

-- Count the daily wins there have been so far (from results, since v3.4)
update public.profiles pr set
  daily_wins = w.n,
  daily_wins_last_day = w.last
from (
  select r.user_id, count(distinct r.day)::integer n, max(r.day) last
    from public.results r
    join public.positions p on p.id = r.position_id and p.daily_date = r.day
   where r.wins > 0
   group by r.user_id
) w
where pr.id = w.user_id;

-- record_try: as before (v4.6), plus the daily wins at the end
create or replace function public.record_try(
  p_day date, p_position_id text, p_strength text, p_result text, p_score numeric,
  p_accuracy numeric default null, p_mistakes integer default 0, p_blunders integer default 0,
  p_takebacks integer default 0, p_resigned boolean default false, p_seconds integer default null,
  p_moves integer default null)
returns public.results
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_user  uuid := auth.uid();
  v_today date := (now() at time zone 'utc')::date;
  v_row   public.results;
  v_win   integer;
  v_moves integer := case when p_moves between 0 and 1000 then p_moves end;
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
     fastest_win_secs, first_won, first_moves, fewest_moves, win_moves_total, win_moves_tries)
  values
    (v_user, p_day, p_position_id, p_strength, 1, case when p_result = 'win' then 1 else 0 end, p_result,
     p_score, p_score, p_accuracy, p_accuracy,
     coalesce(p_mistakes, 0), coalesce(p_blunders, 0), coalesce(p_takebacks, 0),
     v_win, p_result = 'win', v_moves, case when p_result = 'win' then v_moves end,
     case when p_result = 'win' then coalesce(v_moves, 0) else 0 end,
     case when p_result = 'win' and v_moves is not null then 1 else 0 end)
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
    fewest_moves  = case when r.fewest_moves is null then excluded.fewest_moves
                         when excluded.fewest_moves is null then r.fewest_moves
                         else least(r.fewest_moves, excluded.fewest_moves) end,
    win_moves_total = r.win_moves_total + excluded.win_moves_total,
    win_moves_tries = r.win_moves_tries + excluded.win_moves_tries,
    updated_at    = now()
  returning * into v_row;

  insert into public.position_progress as g (user_id, position_id, wins_in_row)
  values (v_user, p_position_id, case when p_result = 'win' then 1 else 0 end)
  on conflict (user_id, position_id) do update set
    wins_in_row = case when p_result = 'win' then g.wins_in_row + 1 else 0 end,
    updated_at  = now();

  update public.profiles set
    streak          = case when streak_last_day = p_day - 1 then streak + 1 else 1 end,
    streak_last_day = p_day
  where id = v_user
    and (streak_last_day is null or streak_last_day < p_day);

  -- Daily wins (v4.9): a win at today's daily position (UK day) counts once that day. Only
  -- today's: a try saved for yesterday (allowed above, for games finished just after midnight)
  -- doesn't count, so an archive position can never be counted by sending yesterday's date
  if p_result = 'win' and p_day = public.puzzle_today()
     and exists (select 1 from public.positions p
                 where p.id = p_position_id and p.daily_date = p_day) then
    update public.profiles set
      daily_wins          = daily_wins + 1,
      daily_wins_last_day = p_day
    where id = v_user
      and (daily_wins_last_day is null or daily_wins_last_day < p_day);
  end if;

  return v_row;
end;
$$;
