-- playendgames+ v3.5 – positions and favourites
--
-- Already applied to the live project (playendgames-live) on 4 Dec 2026, in steps through
-- the Supabase connector. This file is the record of the end result, in one piece, for
-- setting up a new project the same way.
--
-- How it fits together
-- - positions: every endgame. id is D (daily) or U (made by a player) + a random 7-digit
--   number, so the address of a future day can't be guessed. A D made from a player's U keeps
--   the same number (U0573816 → D0573816), points back at it (based_on) and keeps the credit
--   (created_by).
-- - daily_date: the day a D position is the daily position (UK time). The site reads today's
--   with the public key; the rules below hide future days from everyone, and past days from
--   everyone but Pro players.
-- - material and endgame_category are worked out from the FEN and can't be typed over.
-- - The FEN can never be changed once a position is added (not even in the dashboard).
-- - Players can only change difficulty, title and notes, and only on their own U positions.
-- - favourites: one row per player per position (Pro only to add). A favourited position
--   stays visible to that player after its day has passed.
-- - results must point at a scheduled daily position (same day and id).
--
-- Adding and scheduling a daily position (SQL Editor):
--   insert into public.positions (id, fen, difficulty, title, daily_date)
--   values (public.new_position_id('D'), '<FEN>', 'beginner', '<title>', date '2026-12-07');


/* =====================================================================
   1. POSITIONS
   ===================================================================== */
create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to authenticated;

-- Count one piece letter on the board part of a FEN
create function private.fen_count(fen text, piece text) returns integer
language sql immutable set search_path = '' as $$
  select length(split_part(fen, ' ', 1)) - length(replace(split_part(fen, ' ', 1), piece, ''))
$$;

-- e.g. 'KRP v KR' (White first, pieces in K Q R B N P order)
create function private.fen_material(fen text) returns text
language sql immutable set search_path = '' as $$
  select
    'K' || repeat('Q', private.fen_count(fen, 'Q')) || repeat('R', private.fen_count(fen, 'R'))
        || repeat('B', private.fen_count(fen, 'B')) || repeat('N', private.fen_count(fen, 'N'))
        || repeat('P', private.fen_count(fen, 'P'))
    || ' v ' ||
    'K' || repeat('Q', private.fen_count(fen, 'q')) || repeat('R', private.fen_count(fen, 'r'))
        || repeat('B', private.fen_count(fen, 'b')) || repeat('N', private.fen_count(fen, 'n'))
        || repeat('P', private.fen_count(fen, 'p'))
$$;

-- pawn / minor_piece / rook / queen / mixed_piece, from the pieces other than kings and pawns
create function private.fen_endgame_category(fen text) returns text
language sql immutable set search_path = '' as $$
  with c as (
    select private.fen_count(fen, 'Q') + private.fen_count(fen, 'q') as queens,
           private.fen_count(fen, 'R') + private.fen_count(fen, 'r') as rooks,
           private.fen_count(fen, 'B') + private.fen_count(fen, 'b')
             + private.fen_count(fen, 'N') + private.fen_count(fen, 'n') as minors
  )
  select case
    when queens = 0 and rooks = 0 and minors = 0 then 'pawn'
    when rooks = 0 and minors = 0 then 'queen'
    when queens = 0 and minors = 0 then 'rook'
    when queens = 0 and rooks = 0 then 'minor_piece'
    else 'mixed_piece'
  end
  from c
$$;

create table public.positions (
  id                text primary key check (id ~ '^[DU][0-9]{7}$'),
  num               text generated always as (substr(id, 2)) stored,
  fen               text not null check (char_length(fen) between 15 and 100),
  title             text check (char_length(title) <= 60),
  start_eval        numeric,
  notes             text check (char_length(notes) <= 1000),
  source            text check (char_length(source) <= 100),
  created_by        uuid references auth.users(id) on delete set null,
  based_on          text unique references public.positions(id) on delete set null,
  created_at        timestamptz not null default now(),
  difficulty        text check (difficulty in ('beginner', 'intermediate', 'master', 'grandmaster')),
  material          text generated always as (private.fen_material(fen)) stored,
  endgame_category  text generated always as (private.fen_endgame_category(fen)) stored,
  daily_date        date unique check (daily_date is null or left(id, 1) = 'D'),
  constraint positions_daily_date_id_key unique (daily_date, id),
  -- a D position made from a U one keeps the same seven-digit number
  constraint positions_based_on_same_number
    check (based_on is null or (left(id, 1) = 'D' and based_on = 'U' || substr(id, 2)))
);

comment on table public.positions is
  'Library of positions (playendgames+). D = daily, U = user created. The goal is always to win. A D made from a U keeps the same number; based_on points at the U.';

-- Numbers are unique across D and U, except a D that was converted from its U
create unique index positions_num_unique on public.positions (num) where based_on is null;
create index positions_created_by_idx on public.positions (created_by);

-- Today's puzzle day, on UK time
create function public.puzzle_today() returns date
language sql stable set search_path = '' as $$ select (now() at time zone 'Europe/London')::date $$;

-- New random ID with a number not used by any D or U position
create function public.new_position_id(prefix text) returns text
language plpgsql volatile set search_path = '' as $$
declare n text;
begin
  if prefix not in ('D', 'U') then raise exception 'prefix must be D or U'; end if;
  loop
    n := lpad((('x' || substr(md5(gen_random_uuid()::text), 1, 8))::bit(32)::bigint % 10000000)::text, 7, '0');
    exit when not exists (select 1 from public.positions p where p.num = n);
  end loop;
  return prefix || n;
end;
$$;

-- Copy a U position into a D with the same number, keeping the creator credit
create function public.convert_to_daily(u_id text) returns text
language plpgsql volatile set search_path = '' as $$
declare d_id text;
begin
  if u_id !~ '^U[0-9]{7}$' then raise exception 'Not a user position ID: %', u_id; end if;
  insert into public.positions (id, fen, difficulty, title, start_eval, notes, source, created_by, based_on)
  select 'D' || substr(p.id, 2), p.fen, p.difficulty, p.title, p.start_eval, p.notes, p.source, p.created_by, p.id
  from public.positions p where p.id = u_id
  returning id into d_id;
  if d_id is null then raise exception 'Position % not found', u_id; end if;
  return d_id;
end;
$$;

revoke execute on function public.new_position_id(text) from public, anon, authenticated;
revoke execute on function public.convert_to_daily(text) from public, anon, authenticated;

-- The FEN can never change once a position exists
create function private.positions_lock_fen() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.fen is distinct from old.fen then
    raise exception 'The FEN of a position cannot be changed once it has been added.';
  end if;
  return new;
end;
$$;

create trigger positions_lock_fen before update on public.positions
  for each row execute function private.positions_lock_fen();


/* =====================================================================
   2. FAVOURITES
   ===================================================================== */
create table public.favourites (
  user_id      uuid not null default auth.uid() references auth.users(id) on delete cascade,
  position_id  text not null references public.positions(id) on delete cascade,
  created_at   timestamptz not null default now(),
  primary key (user_id, position_id)
);
comment on table public.favourites is 'One row per player per favourited position (playendgames+). Pro only for now.';
create index favourites_position_id_idx on public.favourites (position_id);

-- Has the signed-in player favourited this position? (reads favourites without RLS to avoid a policy loop)
create function private.is_my_favourite(pid text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.favourites f where f.position_id = pid and f.user_id = (select auth.uid()))
$$;
revoke execute on function private.is_my_favourite(text) from public, anon;
grant execute on function private.is_my_favourite(text) to authenticated;


/* =====================================================================
   3. RESULTS → POSITIONS
   ===================================================================== */
alter table public.results
  add constraint results_daily_position_fkey
  foreign key (day, position_id) references public.positions (daily_date, id);


/* =====================================================================
   4. WHO CAN SEE AND CHANGE WHAT (row-level security)
   ===================================================================== */
alter table public.positions enable row level security;
alter table public.favourites enable row level security;

revoke all on public.positions from anon, authenticated;
grant select on public.positions to anon, authenticated;
grant update (difficulty, title, notes) on public.positions to authenticated;
revoke all on public.favourites from anon, authenticated;
grant select, insert, delete on public.favourites to authenticated;

create policy "Today's position is visible to everyone"
  on public.positions for select to anon, authenticated
  using (daily_date = (select public.puzzle_today()));

create policy "Pro players can see past daily positions"
  on public.positions for select to authenticated
  using (daily_date < (select public.puzzle_today())
         and (select pr.account_type from public.profiles pr where pr.id = (select auth.uid())) = 'pro');

create policy "Players can see their own positions"
  on public.positions for select to authenticated
  using (left(id, 1) = 'U' and created_by = (select auth.uid()));

create policy "Players can see positions they have favourited"
  on public.positions for select to authenticated
  using ((select private.is_my_favourite(positions.id)));

create policy "Creators can edit their own positions"
  on public.positions for update to authenticated
  using (left(id, 1) = 'U' and created_by = (select auth.uid()))
  with check (left(id, 1) = 'U' and created_by = (select auth.uid()));

create policy "Players can see their own favourites"
  on public.favourites for select to authenticated
  using (user_id = (select auth.uid()));

create policy "Pro players can add favourites"
  on public.favourites for insert to authenticated
  with check (user_id = (select auth.uid())
              and (select pr.account_type from public.profiles pr where pr.id = (select auth.uid())) = 'pro'
              and exists (select 1 from public.positions p where p.id = favourites.position_id));

create policy "Players can remove their own favourites"
  on public.favourites for delete to authenticated
  using (user_id = (select auth.uid()));
