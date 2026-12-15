-- playendgames+ v6.7 – player rating (project doc "playendgames – player rating design", agreed 15 December 2026)
--
-- An Elo-style rating from 0 to 2400 (level = (rating − 300) ÷ 300). Each position is an opponent rated
-- 300 + 300 × its unrounded difficulty score. Everyone starts at 600; existing games don't count.
--
-- 1. profiles.rating (default 600, 0–2400) and profiles.rated_games (0). Players can read them (the
--    existing "read their own profile" policy) but not change them: the app's update grant is per column.
-- 2. rating_games: one row per rated game (never used to recalculate). Players read their own rows; only
--    the database writes them. Deleted with the account.
-- 3. private.position_score(pid): the position's unrounded difficulty, (weighted − 1.6) × 1.5 kept
--    between 1 and 7 as the nightly rating does before rounding (e.g. 4.6 → rating 1680). Null for a
--    position with no rating for its current pieces (not rated: doesn't count).
-- 4. record_try works it out after each game that counts:
--    - signed in; first try at that position that day (at any strength); Master strength (2200; training
--      is always 2200); a rated position
--    - result: clean win 1; win with takebacks or after opening the tip 0.75; draw 0.25; loss/resign 0
--    - K 48 for rated games 1–10, 32 for 11–20, 16 after; half K if the position was played in the
--      previous 7 days
--    - expected = 1 ÷ (1 + 10^((position rating − player rating) ÷ 400)); new = old + K × (result − expected),
--      rounded, kept between 0 and 2400
--    - the game's PGN gets [RatingBefore] and [RatingAfter] after its other headers
--    Everything else in record_try is as in v6.2.

-- 1 ---------------------------------------------------------------------------------------------
alter table public.profiles
  add column if not exists rating integer not null default 600,
  add column if not exists rated_games integer not null default 0;
alter table public.profiles drop constraint if exists profiles_rating_range;
alter table public.profiles add constraint profiles_rating_range check (rating between 0 and 2400 and rated_games >= 0);

-- 2 ---------------------------------------------------------------------------------------------
create table if not exists public.rating_games (
  id              bigint generated always as identity primary key,
  user_id         uuid not null references auth.users (id) on delete cascade,
  played_at       timestamptz not null default now(),
  day             date not null,
  position_id     text not null,
  position_rating integer not null,
  rating_before   integer not null,
  rating_after    integer not null,
  change          integer not null,
  result_score    numeric(3, 2) not null,
  k               smallint not null,
  half_k          boolean not null default false
);
create index if not exists rating_games_user on public.rating_games (user_id, played_at);
alter table public.rating_games enable row level security;
drop policy if exists "Players can read their own rating games" on public.rating_games;
create policy "Players can read their own rating games" on public.rating_games
  for select to authenticated using ((select auth.uid()) = user_id);
revoke all on public.rating_games from anon, authenticated;
grant select on public.rating_games to authenticated;

-- 3 ---------------------------------------------------------------------------------------------
create or replace function private.position_score(pid text)
returns numeric
language sql
stable security definer
set search_path = ''
as $$
  select greatest(1, least(7, (r.weighted - 1.6) * 1.5))
    from public.position_ratings r join public.positions p on p.id = r.position_id and p.fen = r.fen
   where r.position_id = pid and r.weighted is not null
$$;
revoke execute on function private.position_score(text) from public, anon, authenticated;

-- 4 ---------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.record_try(p_day date, p_position_id text, p_strength text, p_result text, p_score numeric, p_accuracy numeric DEFAULT NULL::numeric, p_mistakes integer DEFAULT 0, p_blunders integer DEFAULT 0, p_takebacks integer DEFAULT 0, p_resigned boolean DEFAULT false, p_seconds integer DEFAULT NULL::integer, p_moves integer DEFAULT NULL::integer, p_game jsonb DEFAULT NULL::jsonb, p_from_rec boolean DEFAULT false, p_tip_opened boolean DEFAULT false)
 RETURNS results
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_user  uuid := auth.uid();
  v_today date := (now() at time zone 'utc')::date;
  v_row   public.results;
  v_win   integer;
  v_moves integer := case when p_moves between 0 and 1000 then p_moves end;
  v_game  jsonb;
  -- v6.7 player rating
  v_first  boolean;
  v_pscore numeric;
  v_prate  integer;
  v_before integer;
  v_after  integer;
  v_rated  integer;
  v_s      numeric;
  v_k      integer;
  v_half   boolean;
  v_e      numeric;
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
  if left(p_position_id, 1) = 'T' then p_strength := '2200'; end if;
  v_win := case when p_result = 'win' and p_seconds >= 0 then p_seconds end;

  if jsonb_typeof(p_game) = 'object' and jsonb_typeof(p_game -> 'pgn') = 'string'
     and length(p_game ->> 'pgn') between 1 and 40000 then
    v_game := jsonb_build_object(
      'played_at',   to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
      'result',      left(coalesce(p_game ->> 'result', ''), 10),
      'termination', left(coalesce(p_game ->> 'termination', ''), 40),
      'pgn',         p_game ->> 'pgn');
  end if;

  /* v6.7: player rating (project doc "playendgames – player rating design"). Only the first try at a
     position that day (at any strength), at Master (2200), on a rated position. Worked out here, so the
     app can't set it; the history goes in rating_games, and the game's PGN gets [RatingBefore] and
     [RatingAfter]. */
  v_first := not exists (select 1 from public.results x
                         where x.user_id = v_user and x.day = p_day and x.position_id = p_position_id);
  if v_first and p_strength = '2200' then
    v_pscore := private.position_score(p_position_id);
    if v_pscore is not null then
      select pr.rating, pr.rated_games into v_before, v_rated from public.profiles pr where pr.id = v_user for update;
      if v_before is not null then
        v_prate := round(300 + 300 * v_pscore);
        v_s := case when p_result = 'win' then
                      case when coalesce(p_takebacks, 0) > 0 or coalesce(p_tip_opened, false) then 0.75 else 1 end
                    when p_result = 'draw' then 0.25
                    else 0 end;
        v_k := case when v_rated < 10 then 48 when v_rated < 20 then 32 else 16 end;
        v_half := exists (select 1 from public.results x
                          where x.user_id = v_user and x.position_id = p_position_id
                            and x.day between p_day - 7 and p_day - 1);
        v_e := 1 / (1 + power(10::numeric, (v_prate - v_before) / 400.0));
        v_after := greatest(0, least(2400, round(v_before + v_k * (case when v_half then 0.5 else 1 end) * (v_s - v_e))));

        update public.profiles set rating = v_after, rated_games = rated_games + 1 where id = v_user;
        insert into public.rating_games
          (user_id, day, position_id, position_rating, rating_before, rating_after, change, result_score, k, half_k)
        values
          (v_user, p_day, p_position_id, v_prate, v_before, v_after, v_after - v_before, v_s, v_k, v_half);

        if v_game is not null then
          v_game := jsonb_set(v_game, '{pgn}', to_jsonb(regexp_replace(v_game ->> 'pgn', E'\n\n',
                      E'\n[RatingBefore "' || v_before || E'"]\n[RatingAfter "' || v_after || E'"]\n\n')));
        end if;
      end if;
    end if;
  end if;

  insert into public.results as r
    (user_id, day, position_id, strength, tries, wins, best_result,
     first_score, best_score, first_accuracy, best_accuracy, mistakes, blunders, takebacks,
     fastest_win_secs, first_won, first_moves, fewest_moves, win_moves_total, win_moves_tries, games, tip_opened)
  values
    (v_user, p_day, p_position_id, p_strength, 1, case when p_result = 'win' then 1 else 0 end, p_result,
     p_score, p_score, p_accuracy, p_accuracy,
     coalesce(p_mistakes, 0), coalesce(p_blunders, 0), coalesce(p_takebacks, 0),
     v_win, p_result = 'win', v_moves, case when p_result = 'win' then v_moves end,
     case when p_result = 'win' then coalesce(v_moves, 0) else 0 end,
     case when p_result = 'win' and v_moves is not null then 1 else 0 end,
     case when v_game is null then '[]'::jsonb
          else jsonb_build_array(jsonb_build_object('try', 1) || v_game) end, coalesce(p_tip_opened, false))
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
    games         = case when v_game is null then r.games
                         else r.games || jsonb_build_array(jsonb_build_object('try', r.tries + 1) || v_game) end,
    tip_opened    = r.tip_opened or excluded.tip_opened,   -- v6.2: never cleared during the day
    updated_at    = now()
  returning * into v_row;

  insert into public.position_progress as g (user_id, position_id, wins_in_row)
  values (v_user, p_position_id, case when p_result = 'win' then 1 else 0 end)
  on conflict (user_id, position_id) do update set
    wins_in_row = case when p_result = 'win' then g.wins_in_row + 1 else 0 end,
    updated_at  = now();

  if left(p_position_id, 1) = 'T' then
    perform private.update_review(v_user, p_position_id, p_day, p_result, p_score, coalesce(p_from_rec, false));
  end if;

  update public.profiles set
    streak          = case when streak_last_day = p_day - 1 then streak + 1 else 1 end,
    streak_last_day = p_day
  where id = v_user
    and (streak_last_day is null or streak_last_day < p_day);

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
$function$;
