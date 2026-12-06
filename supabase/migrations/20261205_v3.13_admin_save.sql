-- playendgames+ v3.13 – changes since 20261204_v3.10_admin.sql
--
-- Applied to the live project (playendgames-live) on 5 Dec 2026 through the Supabase
-- connector. This file is the record, for setting up a new project the same way.
--
-- admin_save_position: how admin.html adds a daily position (D code) or changes one. Admins
-- only (the function checks), so no one else can add or change daily positions.
-- - New (p_id blank): checks the FEN, makes a new D code, credits the admin (created_by).
-- - Existing (p_id = a D code): changes title, date, difficulty, start evaluation, source,
--   notes and "Set up by". The FEN can't change (positions_lock_fen).
-- - Difficulty is required. The date can be blank (pick it later).
-- - Dates: today or later, one position per day. A position that has already been a daily
--   one (its date is today or earlier) keeps its date, so players' tries stay with the right
--   position.
-- - A blank title is made from the pieces; blank source/notes/set-up-by are left empty.
-- Errors come back with a short message in "details" for admin.html to show.

create function public.admin_save_position(
  p_id          text    default null,
  p_fen         text    default null,
  p_title       text    default null,
  p_daily_date  date    default null,
  p_difficulty  text    default null,
  p_start_eval  numeric default null,
  p_source      text    default null,
  p_notes       text    default null,
  p_set_by_name text    default null)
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

  if p_id is null or btrim(p_id) = '' then
    /* ---------- a new daily position ---------- */
    f := btrim(regexp_replace(coalesce(p_fen, ''), '\s+', ' ', 'g'));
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
    if p_daily_date is not null and p_daily_date < today then
      raise exception 'date_past' using detail = 'Pick today or a later date.';
    end if;
    insert into public.positions
      (id, fen, is_daily, created_by, title, daily_date, difficulty, start_eval, source, notes, set_by_name)
    values
      ('new', f, true, auth.uid(), nullif(btrim(p_title), ''), p_daily_date,
       p_difficulty::public.difficulty_level, p_start_eval,
       nullif(btrim(p_source), ''), nullif(btrim(p_notes), ''), nullif(btrim(p_set_by_name), ''))
    returning * into r;
  else
    /* ---------- changes to a daily position ---------- */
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
    update public.positions p set
      title       = nullif(btrim(p_title), ''),   -- blank: made from the pieces (positions_default_title)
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
revoke execute on function public.admin_save_position(text, text, text, date, text, numeric, text, text, text) from public, anon;
grant execute on function public.admin_save_position(text, text, text, date, text, numeric, text, text, text) to authenticated;
