-- playendgames+ v5.5 – training (T) positions, tips and the Recommended tile from spaced repetition
-- (Rob's plan "Spaced repetition and training positions", 11 December 2026; built 12 December 2026).
--
-- Applied to playendgames-live through the Supabase connector on Rob's go-ahead ("build this now in
-- UAT"). Only adds things, so live pages from before v5.5 keep working. Applied AFTER the private
-- migration in playendgames-tools (20261212_spaced_repetition.sql), which makes the private table
-- and the scheduling rules this file calls (private.update_review, private.recommended). Those rules
-- are kept private, like the rating method; this file only shows that they're called.
--
-- 1. T positions: codes T1234567 from the same code generator; never daily (is_daily false, no date);
--    one T code per layout. Rated nightly like D and U positions (the rating script reads every
--    position); never put on the daily schedule (position_ratings_apply only schedules D).
-- 2. theme (the group, e.g. "Rook endings: Lucena") and tip (a short player-facing hint shown behind
--    a tip button under the board before the first move) on positions. Any position can have a tip:
--    admins write them on the admin page, players for their own U positions.
-- 3. Who can see a T position: admins; players who favourited it (as before); players who have played
--    it; through my_recommended() and shared links (shared_position, as U positions).
-- 4. admin_save_position: p_kind ('daily' or 'training'), p_theme, p_tip. A training position's
--    title always starts "Training: ". New training positions start Provisional when p_status says so.
-- 5. admin_delete_position: also T positions nobody has played.
-- 6. position_par and the new position_tip: also for T positions.
-- 7. record_try: T positions are always played at master strength (2200); after each try at a T
--    position, private.update_review moves its due day. New argument p_from_rec (played straight
--    from the Recommended tile), default false.
-- 8. my_recommended(p_day): which training position the Recommended tile shows, with its stats for
--    the progress ring. Nothing when nothing is due.

-- 1. T codes ---------------------------------------------------------------------------------------
alter table public.positions drop constraint if exists positions_id_check;
alter table public.positions add constraint positions_id_check check (id ~ '^[DUT][0-9]{7}$');

create or replace function public.new_position_id(prefix text)
returns text language plpgsql set search_path to '' as $$
declare
  n text;
begin
  if prefix not in ('D', 'U', 'T') then
    raise exception 'prefix must be D, U or T';
  end if;
  loop
    n := lpad(
      (('x' || substr(md5(gen_random_uuid()::text), 1, 8))::bit(32)::bigint % 10000000)::text,
      7, '0');
    exit when not exists (select 1 from public.positions p where p.num = n);
  end loop;
  return prefix || n;
end;
$$;

create unique index if not exists positions_t_fen_key_unique on public.positions (fen_key) where left(id, 1) = 'T';

-- 2. theme and tip ---------------------------------------------------------------------------------
alter table public.positions add column if not exists theme text check (char_length(theme) <= 60);
alter table public.positions add column if not exists tip text check (char_length(tip) <= 280);
grant update (tip) on public.positions to authenticated;   -- players: their own U positions (policy below)

-- 3. Seeing T positions ----------------------------------------------------------------------------
create or replace function private.has_played(pid text)
returns boolean language sql stable security definer set search_path to '' as $$
  select exists (select 1 from public.results r where r.position_id = pid and r.user_id = (select auth.uid()))
$$;
drop policy if exists "Players can see training positions they have played" on public.positions;
create policy "Players can see training positions they have played" on public.positions
  for select to authenticated using (left(id, 1) = 'T' and (select private.has_played(positions.id)));

-- 4. admin_save_position with training positions -----------------------------------------------------
drop function if exists public.admin_save_position(text, text, text, date, text, numeric, text, text, text);
create or replace function public.admin_save_position(
  p_id text default null, p_fen text default null, p_title text default null, p_daily_date date default null,
  p_difficulty text default null, p_start_eval numeric default null, p_source text default null,
  p_notes text default null, p_set_by_name text default null,
  p_kind text default 'daily', p_theme text default null, p_tip text default null, p_status text default null)
returns public.positions
language plpgsql security definer set search_path to '' as $$
declare
  r public.positions;
  f text;
  parts text[];
  board text;
  today date := public.puzzle_today();
  other text;
  nice text := to_char(p_daily_date, 'FMDay FMDD FMMonth YYYY');
  new_title text := nullif(btrim(p_title), '');
  diff text := nullif(btrim(p_difficulty), '');
  training boolean := coalesce(p_kind, 'daily') = 'training' or left(coalesce(p_id, ''), 1) = 'T';
  kind text := case when training then 'T' else 'D' end;
  st text := nullif(btrim(p_status), '');
begin
  if not private.is_admin() then
    raise exception 'not_admin' using detail = 'Only admins can save daily positions.';
  end if;
  if diff is not null and diff not in ('beginner', 'intermediate', 'master', 'grandmaster') then
    raise exception 'difficulty_invalid' using detail = 'Choose a difficulty from the list.';
  end if;
  if st is not null and st not in ('confirmed', 'provisional') then
    raise exception 'status_invalid' using detail = 'Status is confirmed or provisional.';
  end if;
  if training then
    if p_daily_date is not null then
      raise exception 'training_no_date' using detail = 'Training positions are never daily positions, so they have no date.';
    end if;
    -- Every training position's title starts "Training: "
    if new_title is not null and new_title !~* '^training:' then new_title := 'Training: ' || new_title; end if;
    if new_title is not null and char_length(new_title) > 60 then
      raise exception 'title_long' using detail = 'Keep the title to 60 characters, “Training: ” included.';
    end if;
  end if;
  if p_daily_date is not null then
    select p.id into other from public.positions p where p.daily_date = p_daily_date and p.id is distinct from p_id;
    if other is not null then
      raise exception 'date_taken' using detail = nice || ' already has ' || other || '.';
    end if;
  end if;

  if p_fen is not null and btrim(p_fen) <> '' then
    f := btrim(regexp_replace(p_fen, '\s+', ' ', 'g'));
    parts := string_to_array(f, ' ');
    if array_length(parts, 1) = 4 then f := f || ' 0 1';
    elsif array_length(parts, 1) = 5 then f := f || ' 1'; end if;
    parts := string_to_array(f, ' ');
    board := parts[1];
    if array_length(parts, 1) <> 6
       or board !~ '^([pnbrqkPNBRQK1-8]+/){7}[pnbrqkPNBRQK1-8]+$'
       or parts[2] not in ('w', 'b')
       or parts[3] !~ '^(-|K?Q?k?q?)$' or parts[3] = ''
       or parts[4] !~ '^(-|[a-h][36])$'
       or private.fen_count(f, 'K') <> 1 or private.fen_count(f, 'k') <> 1
       or exists (select 1 from unnest(string_to_array(board, '/')) rk
                  where (select sum(case when ch ~ '[1-8]' then ch::int else 1 end)
                         from regexp_split_to_table(rk, '') ch) <> 8) then
      raise exception 'invalid_fen' using detail = 'That position isn’t valid.';
    end if;
  end if;

  if f is not null then
    select p.id || case when kind = 'D' then coalesce(' (' || to_char(p.daily_date, 'FMDy FMDD FMMon YYYY') || ')', ' (no date yet)') else '' end
      into other
      from public.positions p
     where left(p.id, 1) = kind and p.fen_key = private.fen_key(f) and p.id is distinct from p_id
     limit 1;
    if other is not null then
      raise exception 'duplicate_position' using detail = 'Same pieces as ' || other || '. Change the position, or edit that one instead.';
    end if;
  end if;

  if p_id is null or btrim(p_id) = '' then
    if f is null then
      raise exception 'invalid_fen' using detail = 'That position isn’t valid.';
    end if;
    if p_daily_date is not null and p_daily_date < today then
      raise exception 'date_past' using detail = 'Pick today or a later date.';
    end if;
    insert into public.positions
      (id, fen, is_daily, created_by, title, daily_date, difficulty, start_eval, source, notes, set_by_name,
       theme, tip, status)
    values
      (case when training then public.new_position_id('T') else 'new' end, f, not training, auth.uid(),
       coalesce(new_title, case when training then left('Training: ' || private.fen_title(f), 60) end),
       p_daily_date, diff::public.difficulty_level, p_start_eval,
       nullif(btrim(p_source), ''), nullif(btrim(p_notes), ''), nullif(btrim(p_set_by_name), ''),
       nullif(btrim(p_theme), ''), nullif(btrim(p_tip), ''), coalesce(st, 'confirmed'))
    returning * into r;
  else
    select * into r from public.positions p where p.id = p_id for update;
    if r.id is null or left(r.id, 1) not in ('D', 'T') then
      raise exception 'not_found' using detail = 'That position wasn’t found.';
    end if;
    if r.daily_date is distinct from p_daily_date then
      if r.daily_date is not null and r.daily_date <= today then
        raise exception 'date_locked' using detail = 'This was already the daily position on '
          || to_char(r.daily_date, 'FMDay FMDD FMMonth YYYY') || ', so its date can’t change.';
      end if;
      if p_daily_date is not null and p_daily_date < today then
        raise exception 'date_past' using detail = 'Pick today or a later date.';
      end if;
    end if;

    if f is not null and f <> r.fen then
      if r.daily_date is not null and r.daily_date <= today then
        raise exception 'fen_locked' using detail = 'This was already the daily position on '
          || to_char(r.daily_date, 'FMDay FMDD FMMonth YYYY') || ', so its pieces can’t change. Save it as a new position instead.';
      end if;
      if exists (select 1 from public.results x where x.position_id = r.id)
         or exists (select 1 from public.favourites x where x.position_id = r.id) then
        raise exception 'fen_in_use' using detail = 'Players have already played or favourited this position, so its pieces can’t change. Save it as a new position instead.';
      end if;
      if new_title is not null and new_title = private.fen_title(r.fen) then
        new_title := null;
      end if;
      perform set_config('pe.fen_edit', 'on', true);
      update public.positions p set fen = f where p.id = r.id;
      perform set_config('pe.fen_edit', '', true);
    end if;

    update public.positions p set
      title       = case when training then coalesce(new_title, p.title) else new_title end,
      daily_date  = p_daily_date,
      difficulty  = coalesce(diff::public.difficulty_level, p.difficulty),
      start_eval  = p_start_eval,
      source      = nullif(btrim(p_source), ''),
      notes       = nullif(btrim(p_notes), ''),
      set_by_name = nullif(btrim(p_set_by_name), ''),
      theme       = case when training then nullif(btrim(p_theme), '') else p.theme end,
      tip         = nullif(btrim(p_tip), ''),
      status      = coalesce(st, p.status)
    where p.id = p_id
    returning * into r;
  end if;
  return r;
end;
$$;
revoke all on function public.admin_save_position(text, text, text, date, text, numeric, text, text, text, text, text, text, text) from public, anon;
grant execute on function public.admin_save_position(text, text, text, date, text, numeric, text, text, text, text, text, text, text) to authenticated, service_role;

-- 5. admin_delete_position: T positions too --------------------------------------------------------
create or replace function public.admin_delete_position(p_id text)
returns void language plpgsql security definer set search_path to '' as $$
declare r public.positions;
begin
  if not private.is_admin() then
    raise exception 'not_admin' using detail = 'Only admins can delete positions.';
  end if;
  select * into r from public.positions where id = p_id for update;
  if r.id is null or left(r.id, 1) not in ('D', 'T') then
    raise exception 'not_found' using detail = 'That position wasn’t found.';
  end if;
  if r.daily_date is not null and r.daily_date <= public.puzzle_today() then
    raise exception 'already_played' using detail = 'This was already the daily position on '
      || to_char(r.daily_date, 'FMDay FMDD FMMonth YYYY') || ', so it can’t be deleted.';
  end if;
  if exists (select 1 from public.results x where x.position_id = r.id) then
    raise exception 'in_use' using detail = 'Someone has already played this position, so it can’t be deleted.';
  end if;
  update public.position_candidates set rejected = true where used_position_id = r.id;
  delete from public.positions where id = r.id;
end;
$$;

-- 6. par and tip -----------------------------------------------------------------------------------
-- Who may see a position's par or tip: today's or a past daily position, a favourite, your own U, a
-- confirmed T position, or an admin
create or replace function private.can_see_extras(p public.positions)
returns boolean language sql stable security definer set search_path to '' as $$
  select (left(p.id, 1) = 'D' and p.daily_date is not null and p.daily_date <= public.puzzle_today())
      or private.is_my_favourite(p.id)
      or (left(p.id, 1) = 'U' and p.created_by = (select auth.uid()))
      or (left(p.id, 1) = 'T' and p.status = 'confirmed')
      or private.is_admin()
$$;

create or replace function public.position_par(p_id text default null, p_fen text default null)
returns smallint language sql stable security definer set search_path to '' as $$
  select r.white_moves
  from public.positions p
  join public.position_ratings r on r.position_id = p.id and r.fen = p.fen
  where (p.id = p_id
         or (p_id is null and p_fen is not null and left(p.id, 1) = 'D' and p.fen_key = private.fen_key(p_fen)))
    and private.can_see_extras(p)
  limit 1
$$;

create or replace function public.position_tip(p_id text default null, p_fen text default null)
returns text language sql stable security definer set search_path to '' as $$
  select p.tip
  from public.positions p
  where (p.id = p_id
         or (p_id is null and p_fen is not null and left(p.id, 1) = 'D' and p.fen_key = private.fen_key(p_fen)))
    and p.tip is not null
    and private.can_see_extras(p)
  limit 1
$$;
revoke all on function public.position_tip(text, text) from public;
grant execute on function public.position_tip(text, text) to anon, authenticated, service_role;

-- 7. record_try: master strength for T positions, and the practice schedule -------------------------
drop function if exists public.record_try(date, text, text, text, numeric, numeric, integer, integer, integer, boolean, integer, integer, jsonb);
create or replace function public.record_try(p_day date, p_position_id text, p_strength text, p_result text,
  p_score numeric, p_accuracy numeric default null, p_mistakes integer default 0, p_blunders integer default 0,
  p_takebacks integer default 0, p_resigned boolean default false, p_seconds integer default null,
  p_moves integer default null, p_game jsonb default null, p_from_rec boolean default false)
returns public.results
language plpgsql security definer set search_path to '' as $$
declare
  v_user  uuid := auth.uid();
  v_today date := (now() at time zone 'utc')::date;
  v_row   public.results;
  v_win   integer;
  v_moves integer := case when p_moves between 0 and 1000 then p_moves end;
  v_game  jsonb;   -- this try's games entry, without its try number (null: nothing to add)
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
  if left(p_position_id, 1) = 'T' then p_strength := '2200'; end if;   -- v5.5: training is always at master strength
  v_win := case when p_result = 'win' and p_seconds >= 0 then p_seconds end;

  if jsonb_typeof(p_game) = 'object' and jsonb_typeof(p_game -> 'pgn') = 'string'
     and length(p_game ->> 'pgn') between 1 and 40000 then
    v_game := jsonb_build_object(
      'played_at',   to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
      'result',      left(coalesce(p_game ->> 'result', ''), 10),
      'termination', left(coalesce(p_game ->> 'termination', ''), 40),
      'pgn',         p_game ->> 'pgn');
  end if;

  insert into public.results as r
    (user_id, day, position_id, strength, tries, wins, best_result,
     first_score, best_score, first_accuracy, best_accuracy, mistakes, blunders, takebacks,
     fastest_win_secs, first_won, first_moves, fewest_moves, win_moves_total, win_moves_tries, games)
  values
    (v_user, p_day, p_position_id, p_strength, 1, case when p_result = 'win' then 1 else 0 end, p_result,
     p_score, p_score, p_accuracy, p_accuracy,
     coalesce(p_mistakes, 0), coalesce(p_blunders, 0), coalesce(p_takebacks, 0),
     v_win, p_result = 'win', v_moves, case when p_result = 'win' then v_moves end,
     case when p_result = 'win' then coalesce(v_moves, 0) else 0 end,
     case when p_result = 'win' and v_moves is not null then 1 else 0 end,
     case when v_game is null then '[]'::jsonb
          else jsonb_build_array(jsonb_build_object('try', 1) || v_game) end)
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
    updated_at    = now()
  returning * into v_row;

  insert into public.position_progress as g (user_id, position_id, wins_in_row)
  values (v_user, p_position_id, case when p_result = 'win' then 1 else 0 end)
  on conflict (user_id, position_id) do update set
    wins_in_row = case when p_result = 'win' then g.wins_in_row + 1 else 0 end,
    updated_at  = now();

  -- v5.5: the practice schedule for a training position (private rules)
  if left(p_position_id, 1) = 'T' then
    perform private.update_review(v_user, p_position_id, p_day, p_result, p_score, coalesce(p_from_rec, false));
  end if;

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
revoke all on function public.record_try(date, text, text, text, numeric, numeric, integer, integer, integer, boolean, integer, integer, jsonb, boolean) from public, anon;
grant execute on function public.record_try(date, text, text, text, numeric, numeric, integer, integer, integer, boolean, integer, integer, jsonb, boolean) to authenticated, service_role;

-- 8. my_recommended ---------------------------------------------------------------------------------
create or replace function public.my_recommended(p_day date)
returns table (id text, fen text, title text, theme text, tip text, difficulty public.difficulty_level,
               due_on date, is_new boolean, tries integer, wins integer, wins_in_row integer, best numeric)
language plpgsql security definer set search_path to '' as $$
declare
  v_user  uuid := auth.uid();
  v_today date := (now() at time zone 'utc')::date;
begin
  if v_user is null then return; end if;
  if p_day is null or p_day not between v_today - 1 and v_today + 1 then p_day := v_today; end if;
  return query
    select p.id, p.fen, p.title, p.theme, p.tip, p.difficulty, x.due_on, x.is_new,
           coalesce((select sum(r.tries)::int from public.results r where r.user_id = v_user and r.position_id = p.id), 0),
           coalesce((select sum(r.wins)::int from public.results r where r.user_id = v_user and r.position_id = p.id), 0),
           coalesce((select g.wins_in_row from public.position_progress g where g.user_id = v_user and g.position_id = p.id), 0),
           (select max(r.best_score) from public.results r where r.user_id = v_user and r.position_id = p.id)
      from private.recommended(v_user, p_day) x
      join public.positions p on p.id = x.position_id;
end;
$$;
revoke all on function public.my_recommended(date) from public, anon;
grant execute on function public.my_recommended(date) to authenticated, service_role;
