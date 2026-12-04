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
