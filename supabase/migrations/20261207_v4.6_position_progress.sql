-- v4.6: progress at each position for My endgames (New, Started, Learning, Winning, Mastered).
-- Applied to playendgames-live on Rob's go-ahead ("apply the database change").
--
-- New, Started, Learning and Winning come from the totals already in results
-- (tries and wins summed over every day). Mastered needs the order of tries, which
-- results doesn't keep, so position_progress keeps one number per player and position:
-- wins in a row, updated by record_try. It starts counting from v4.6.
--
-- my_progress() returns, for the signed-in player, each position they've played with
-- tries, wins and wins in a row.

create table if not exists public.position_progress (
  user_id     uuid not null references auth.users(id) on delete cascade,
  position_id text not null references public.positions(id) on delete cascade,
  wins_in_row integer not null default 0 check (wins_in_row >= 0),
  updated_at  timestamptz not null default now(),
  primary key (user_id, position_id)
);
alter table public.position_progress enable row level security;
drop policy if exists "Players can read their own progress" on public.position_progress;
create policy "Players can read their own progress" on public.position_progress
  for select to authenticated using ((select auth.uid()) = user_id);
revoke all on public.position_progress from anon, authenticated;
grant select on public.position_progress to authenticated;
grant all on public.position_progress to service_role;

create or replace function public.my_progress()
returns table (position_id text, tries integer, wins integer, wins_in_row integer)
language sql
stable
security invoker
set search_path to ''
as $$
  select r.position_id, sum(r.tries)::integer, sum(r.wins)::integer,
         coalesce(max(g.wins_in_row), 0)::integer
    from public.results r
    left join public.position_progress g
      on g.user_id = r.user_id and g.position_id = r.position_id
   where r.user_id = (select auth.uid())
   group by r.position_id
$$;
revoke execute on function public.my_progress() from public, anon;
grant execute on function public.my_progress() to authenticated, service_role;

-- record_try as in v4.2, with the wins-in-a-row update added before the streak
create or replace function public.record_try(p_day date, p_position_id text, p_strength text, p_result text, p_score numeric,
  p_accuracy numeric DEFAULT NULL::numeric, p_mistakes integer DEFAULT 0, p_blunders integer DEFAULT 0,
  p_takebacks integer DEFAULT 0, p_resigned boolean DEFAULT false, p_seconds integer DEFAULT NULL::integer,
  p_moves integer DEFAULT NULL::integer)
 returns public.results
 language plpgsql
 security definer
 set search_path to ''
as $function$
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

  -- Wins in a row at this position (v4.6), for the progress ring in My endgames:
  -- a win adds 1, anything else (loss, draw, resign, a game left part-way) starts again from 0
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

  return v_row;
end;
$function$;

revoke execute on function public.record_try(date, text, text, text, numeric, numeric, integer, integer, integer, boolean, integer, integer) from public, anon;
grant execute on function public.record_try(date, text, text, text, numeric, numeric, integer, integer, integer, boolean, integer, integer) to authenticated, service_role;
