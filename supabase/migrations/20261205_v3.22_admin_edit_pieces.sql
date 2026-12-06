-- playendgames+ v3.22 – changes since 20261205_v3.19_fastest_win.sql
--
-- Applied to the live project (playendgames-live) on 5 Dec 2026 through the Supabase
-- connector. This file is the record, for setting up a new project the same way.
--
-- Admins can change the pieces (FEN) of a daily position from admin.html ("Edit position").
-- - Only through admin_save_position, and only while the position has never been the daily
--   one: no date yet, or a date after today. Today's and earlier ones stay locked.
-- - Not if anyone has played it or favourited it (rows in results or favourites), so no
--   player's record ever points at different pieces.
-- - Every other change to a FEN is still refused by positions_lock_fen. The function lets
--   its own update through by setting pe.fen_edit for that one transaction.
-- - If the title was the one made from the old pieces, it is made again from the new ones.
-- - Material, category and fen_key are worked out from the FEN by the database, as before.

create or replace function private.positions_lock_fen()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.fen is distinct from old.fen and coalesce(current_setting('pe.fen_edit', true), '') <> 'on' then
    raise exception 'The FEN of a position cannot be changed once it has been added.';
  end if;
  return new;
end;
$$;

create or replace function public.admin_save_position(
  p_id text default null,
  p_fen text default null,
  p_title text default null,
  p_daily_date date default null,
  p_difficulty text default null,
  p_start_eval numeric default null,
  p_source text default null,
  p_notes text default null,
  p_set_by_name text default null)
returns public.positions
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.positions;
  f text;
  parts text[];
  board text;
  today date := public.puzzle_today();
  other text;
  nice text := to_char(p_daily_date, 'FMDay FMDD FMMonth YYYY');
  new_title text := nullif(btrim(p_title), '');
begin
  if not private.is_admin() then
    raise exception 'not_admin' using detail = 'Only admins can save daily positions.';
  end if;
  if p_difficulty is null or p_difficulty not in ('beginner', 'intermediate', 'master', 'grandmaster') then
    raise exception 'difficulty_required' using detail = 'Choose a difficulty.';
  end if;
  if p_daily_date is not null then
    select p.id into other from public.positions p where p.daily_date = p_daily_date and p.id is distinct from p_id;
    if other is not null then
      raise exception 'date_taken' using detail = nice || ' already has ' || other || '.';
    end if;
  end if;

  -- The FEN, when one is given: tidied and checked (a new position, or new pieces)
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

  if p_id is null or btrim(p_id) = '' then
    if f is null then
      raise exception 'invalid_fen' using detail = 'That position isn’t valid.';
    end if;
    if p_daily_date is not null and p_daily_date < today then
      raise exception 'date_past' using detail = 'Pick today or a later date.';
    end if;
    insert into public.positions
      (id, fen, is_daily, created_by, title, daily_date, difficulty, start_eval, source, notes, set_by_name)
    values
      ('new', f, true, auth.uid(), new_title, p_daily_date,
       p_difficulty::public.difficulty_level, p_start_eval,
       nullif(btrim(p_source), ''), nullif(btrim(p_notes), ''), nullif(btrim(p_set_by_name), ''))
    returning * into r;
  else
    select * into r from public.positions p where p.id = p_id for update;
    if r.id is null or left(r.id, 1) <> 'D' then
      raise exception 'not_found' using detail = 'That daily position wasn’t found.';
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

    -- New pieces (from v3.22)
    if f is not null and f <> r.fen then
      if r.daily_date is not null and r.daily_date <= today then
        raise exception 'fen_locked' using detail = 'This was already the daily position on '
          || to_char(r.daily_date, 'FMDay FMDD FMMonth YYYY') || ', so its pieces can’t change. Save it as a new position instead.';
      end if;
      if exists (select 1 from public.results x where x.position_id = r.id)
         or exists (select 1 from public.favourites x where x.position_id = r.id) then
        raise exception 'fen_in_use' using detail = 'Players have already played or favourited this position, so its pieces can’t change. Save it as a new position instead.';
      end if;
      -- A title made from the old pieces is made again from the new ones
      if new_title is not null and new_title = private.fen_title(r.fen) then
        new_title := null;
      end if;
      perform set_config('pe.fen_edit', 'on', true);
      update public.positions p set fen = f where p.id = r.id;
      perform set_config('pe.fen_edit', '', true);
    end if;

    update public.positions p set
      title       = new_title,
      daily_date  = p_daily_date,
      difficulty  = p_difficulty::public.difficulty_level,
      start_eval  = p_start_eval,
      source      = nullif(btrim(p_source), ''),
      notes       = nullif(btrim(p_notes), ''),
      set_by_name = nullif(btrim(p_set_by_name), '')
    where p.id = p_id
    returning * into r;
  end if;
  return r;
end;
$$;
