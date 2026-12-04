-- playendgames+ v3.6 – changes since 20261204_v3.5_positions.sql
--
-- Already applied to the live project (playendgames-live) on 4 Dec 2026 through the Supabase
-- connector. This file is the record, for setting up a new project the same way.
--
-- - positions.id is made on save: leave it as "new". is_daily (true = D, false = U) picks the letter.
-- - A blank title is made from the pieces, e.g. "Knight+3 pawns vs Bishop+pawn".
-- - difficulty is required and picked from a list (an enum).
-- - app_settings: one row of app-wide settings. free_favourites_limit (10) is the most
--   favourites a Free player can have; Pro players have no limit. Any signed-in player can
--   now add favourites (previously Pro only).
-- - favourite_position(fen): favourites a position the player set up. One U code per position:
--   if anyone already has it, it's reused (credit stays with whoever made it first); otherwise
--   a U is made, credited to this player. Positions match on fen_key (the FEN without its move
--   counters). D positions are never reused, so an upcoming daily position can't be revealed.
-- - difficulty is required for D positions only (a player's U position may have none).


/* ---------- automatic ID and is_daily ---------- */
alter table public.positions add column is_daily boolean not null default true;
update public.positions set is_daily = (left(id, 1) = 'D');
alter table public.positions add constraint positions_is_daily_matches_id check (is_daily = (left(id, 1) = 'D'));
alter table public.positions alter column id set default 'new';

create function private.positions_set_id() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.id is null or new.id = '' or new.id = 'new' then
    new.id := public.new_position_id(case when new.is_daily then 'D' else 'U' end);
  else
    new.is_daily := left(new.id, 1) = 'D';   -- an ID given by hand (e.g. convert_to_daily) decides
  end if;
  return new;
end;
$$;
revoke execute on function private.positions_set_id() from public, anon, authenticated;
create trigger positions_set_id before insert on public.positions
  for each row execute function private.positions_set_id();


/* ---------- title from the pieces when blank ---------- */
create function private.fen_side_words(fen text, white boolean) returns text
language sql immutable set search_path = '' as $$
  with n as (
    select private.fen_count(fen, case when white then 'Q' else 'q' end) as q,
           private.fen_count(fen, case when white then 'R' else 'r' end) as r,
           private.fen_count(fen, case when white then 'B' else 'b' end) as b,
           private.fen_count(fen, case when white then 'N' else 'n' end) as k,
           private.fen_count(fen, case when white then 'P' else 'p' end) as p
  ), parts as (
    select array_remove(array[
      case when q = 1 then 'queen'  when q > 1 then q || ' queens'  end,
      case when r = 1 then 'rook'   when r > 1 then r || ' rooks'   end,
      case when b = 1 then 'bishop' when b > 1 then b || ' bishops' end,
      case when k = 1 then 'knight' when k > 1 then k || ' knights' end,
      case when p = 1 then 'pawn'   when p > 1 then p || ' pawns'   end
    ], null) as a from n
  ), words as (
    select case when cardinality(a) = 0 then 'king' else array_to_string(a, '+') end as w from parts
  )
  select upper(left(w, 1)) || substr(w, 2) from words
$$;

create function private.fen_title(fen text) returns text
language sql immutable set search_path = '' as $$
  select left(private.fen_side_words(fen, true) || ' vs ' || private.fen_side_words(fen, false), 60)
$$;

create function private.positions_default_title() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.title is null or btrim(new.title) = '' then new.title := private.fen_title(new.fen); end if;
  return new;
end;
$$;
revoke execute on function private.positions_default_title() from public, anon, authenticated;
create trigger positions_default_title before insert or update of title on public.positions
  for each row execute function private.positions_default_title();


/* ---------- difficulty: required, from a list ---------- */
create type public.difficulty_level as enum ('beginner', 'intermediate', 'master', 'grandmaster');
alter table public.positions drop constraint positions_difficulty_check;
alter table public.positions
  alter column difficulty type public.difficulty_level using difficulty::public.difficulty_level,
  alter column difficulty set not null;


/* ---------- app settings and the favourites limit ---------- */
create table public.app_settings (
  id                      boolean primary key default true check (id),
  free_favourites_limit   integer not null default 10 check (free_favourites_limit >= 0),
  updated_at              timestamptz not null default now()
);
insert into public.app_settings default values;
alter table public.app_settings enable row level security;
revoke all on public.app_settings from anon, authenticated;
grant select on public.app_settings to anon, authenticated;
create policy "Everyone can read the settings" on public.app_settings for select to anon, authenticated using (true);

drop policy "Pro players can add favourites" on public.favourites;
create policy "Players can add favourites"
  on public.favourites for insert to authenticated
  with check (user_id = (select auth.uid())
              and exists (select 1 from public.positions p where p.id = favourites.position_id));

create function private.favourites_check_limit() returns trigger
language plpgsql security definer set search_path = '' as $$
declare lim integer; n integer;
begin
  if (select account_type from public.profiles where id = new.user_id) = 'pro' then return new; end if;
  select free_favourites_limit into lim from public.app_settings limit 1;
  perform pg_advisory_xact_lock(hashtext(new.user_id::text));   -- two taps at once can't pass the limit
  select count(*) into n from public.favourites where user_id = new.user_id;
  if n >= coalesce(lim, 10) then
    raise exception 'favourites_limit' using detail = 'Free players can have up to ' || coalesce(lim, 10) || ' favourites.', errcode = 'P0001';
  end if;
  return new;
end;
$$;
revoke execute on function private.favourites_check_limit() from public, anon, authenticated;
create trigger favourites_check_limit before insert on public.favourites
  for each row execute function private.favourites_check_limit();


/* ---------- one U position per position, made when a player favourites it ---------- */
create function private.fen_key(fen text) returns text
language sql immutable set search_path = '' as $$
  select array_to_string((string_to_array(btrim(regexp_replace(fen, '\s+', ' ', 'g')), ' '))[1:4], ' ')
$$;

alter table public.positions add column fen_key text generated always as (private.fen_key(fen)) stored;
create unique index positions_u_fen_key_unique on public.positions (fen_key) where left(id, 1) = 'U';

alter table public.positions alter column difficulty drop not null;
alter table public.positions
  add constraint positions_daily_needs_difficulty check (left(id, 1) = 'U' or difficulty is not null);

create function public.favourite_position(p_fen text)
returns table (id text, fen text, title text)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare
  uid uuid := auth.uid();
  f text := btrim(regexp_replace(coalesce(p_fen, ''), '\s+', ' ', 'g'));
  parts text[];
  board text;
  pid text;
begin
  if uid is null then raise exception 'Not signed in'; end if;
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
  insert into public.positions as p (id, fen, is_daily, created_by)
  values ('new', f, false, uid)
  on conflict (fen_key) where left(id, 1) = 'U' do nothing;
  select p.id into pid from public.positions p where left(p.id, 1) = 'U' and p.fen_key = private.fen_key(f);
  if not exists (select 1 from public.favourites fv where fv.user_id = uid and fv.position_id = pid) then
    insert into public.favourites (user_id, position_id) values (uid, pid);
  end if;
  return query select p.id, p.fen, p.title from public.positions p where p.id = pid;
end;
$$;
revoke execute on function public.favourite_position(text) from public, anon;
grant execute on function public.favourite_position(text) to authenticated;
