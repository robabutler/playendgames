-- playendgames+ v4.2 – move counts for each try (Rob, 6 December 2026)
--
-- The site now sends how many moves White made in each try (p_moves). For each row of
-- results (one player, one day, one position, one opponent strength) the database keeps:
-- - first_won:     was the first try a win?
-- - first_moves:   White's moves in the first try
-- - fewest_moves:  the fewest moves in any winning try
-- - win_moves_total and win_moves_tries: White's moves over every winning try that sent a count,
--   and how many winning tries that was, giving
-- - average_moves: the average moves per winning try (Rob, 6 December 2026: wins only; losses
--   and resigned games don't count)
-- Used for the moves-against-par figure on the result screen (to come) and the monthly check of
-- the difficulty scale in the private ratings email. Rows from before v4.2 have no counts.
--
-- record_try gets p_moves (optional, so the v4.0/v4.1 site keeps working unchanged). It's
-- dropped and made again, not just replaced, so there's only ever one record_try.

alter table public.results
  add column first_won     boolean,
  add column first_moves   integer check (first_moves >= 0),
  add column fewest_moves  integer check (fewest_moves >= 0),
  add column win_moves_total integer not null default 0 check (win_moves_total >= 0),
  add column win_moves_tries integer not null default 0 check (win_moves_tries >= 0),
  add column average_moves numeric generated always as
    (round(win_moves_total::numeric / nullif(win_moves_tries, 0), 1)) stored;

drop function public.record_try(date, text, text, text, numeric, numeric, integer, integer, integer, boolean, integer);

create function public.record_try(p_day date, p_position_id text, p_strength text, p_result text, p_score numeric,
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
