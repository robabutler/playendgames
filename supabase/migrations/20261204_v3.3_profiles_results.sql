-- playendgames+ v3.3 – player tables: profiles and results
--
-- Run once in Supabase: SQL Editor → New query → paste all of this → Run.
-- Safe to run on a project that already has accounts: everyone who has signed up so far
-- gets a profile row at the end.
--
-- How it fits together
-- - Sign-in is Supabase Auth: the email and sign-in details stay in auth.users. These tables
--   only hold the player's random id (uuid), never the email.
-- - Deleting an account (the auth.users row) deletes the player's profile and results with it.
-- - Row-level security: each player can only read their own rows. Players can change only
--   their own name, picture, visibility, time zone and settings. Everything that has to be
--   trusted (account type, streak, results) can only be changed by the database's own code
--   below, or by Rob in the Supabase dashboard.
-- - Results are saved with one call per finished or resigned try: record_try(...). It does
--   all the counting (tries, wins, best score, streak), so the browser can't change them.


/* =====================================================================
   1. PROFILES – one row per player
   ===================================================================== */
create table public.profiles (
  id                     uuid primary key references auth.users (id) on delete cascade,
  created_at             timestamptz not null default now(),
  account_type           text not null default 'free'
                           check (account_type in ('free', 'pro')),
  first_name             text check (char_length(first_name) between 1 and 30),       -- "Hey Rob…"; private
  streak                 integer not null default 0 check (streak >= 0),
  streak_last_day        date,
  settings               jsonb not null default '{}'::jsonb                            -- board colours, strength, Time…
                           check (jsonb_typeof(settings) = 'object' and pg_column_size(settings) <= 4000),
  time_zone              text check (char_length(time_zone) <= 64),                    -- e.g. Europe/London (reminder emails, later)
  player_name            text check (player_name ~ '^[A-Za-z0-9_]{3,20}$'),           -- seen by other players (leaderboards, friends)
  player_name_changed_at timestamptz,                                                  -- set automatically; one change every 30 days
  avatar                 text check (avatar ~ '^[a-z0-9-]{1,30}$'),                    -- e.g. knight-teal; empty = default pawn
  visibility             text not null default 'friends'
                           check (visibility in ('private', 'friends', 'everyone'))
);

-- Player names are unique, ignoring capitals ("Rob" and "rob" are the same name)
create unique index profiles_player_name_unique on public.profiles (lower(player_name));

comment on table public.profiles is 'One row per player (playendgames+). Email is in auth.users.';

-- A profile row is made automatically for every new account
create function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, created_at) values (new.id, new.created_at)
  on conflict (id) do nothing;
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Player name changes: at most one every 30 days for players (Rob, in the dashboard, has no limit).
-- The first name chosen doesn't count as a change.
create function public.profiles_before_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.player_name is distinct from old.player_name then
    if auth.uid() is not null
       and old.player_name is not null
       and old.player_name_changed_at > now() - interval '30 days' then
      raise exception 'Your player name can only be changed once every 30 days.';
    end if;
    new.player_name_changed_at := now();
  end if;
  return new;
end;
$$;

create trigger profiles_before_update
  before update on public.profiles
  for each row execute function public.profiles_before_update();

-- Security: players read and change only their own row, and only these columns
alter table public.profiles enable row level security;

create policy "Players can read their own profile"
  on public.profiles for select to authenticated
  using ((select auth.uid()) = id);

create policy "Players can update their own profile"
  on public.profiles for update to authenticated
  using ((select auth.uid()) = id)
  with check ((select auth.uid()) = id);

revoke insert, update, delete on public.profiles from anon, authenticated;
grant update (first_name, settings, time_zone, player_name, avatar, visibility)
  on public.profiles to authenticated;


/* =====================================================================
   2. RESULTS – one row per player, day, position and opponent strength
   ===================================================================== */
create table public.results (
  user_id        uuid not null references auth.users (id) on delete cascade,
  day            date not null,                          -- the player's local day (midnight to midnight)
  position_id    text not null check (position_id ~ '^[A-Za-z0-9_-]{1,20}$'),   -- e.g. D1
  strength       text not null check (strength in ('1200', '1700', '2200', 'full')),
  tries          integer not null default 1 check (tries >= 1),                -- finished or resigned games
  wins           integer not null default 0 check (wins between 0 and tries),
  best_result    text not null check (best_result in ('win', 'draw', 'loss')),
  first_score    numeric not null check (first_score between 0 and 100),       -- +rating on the 1st try (0 if resigned); never changes
  best_score     numeric not null check (best_score between 0 and 100),        -- best +rating that day (0 if resigned); only goes up
  first_accuracy numeric check (first_accuracy between 0 and 100),             -- accuracy % on the 1st try
  best_accuracy  numeric check (best_accuracy between 0 and 100),              -- accuracy % on the best try
  mistakes       integer not null default 0 check (mistakes >= 0),             -- on the best try
  blunders       integer not null default 0 check (blunders >= 0),             -- on the best try
  takebacks      integer not null default 0 check (takebacks between 0 and 3), -- used on the best try
  updated_at     timestamptz not null default now(),                           -- last played
  primary key (user_id, day, position_id, strength)
);

comment on table public.results is 'One row per player, day, position and opponent strength (playendgames+). Written only by record_try().';

-- For "how hard is this position" across all players, later
create index results_position_day on public.results (position_id, day);

-- Security: players can read their own results; nobody writes them directly
alter table public.results enable row level security;

create policy "Players can read their own results"
  on public.results for select to authenticated
  using ((select auth.uid()) = user_id);

revoke insert, update, delete on public.results from anon, authenticated;


/* =====================================================================
   3. record_try – save one finished or resigned try
   =====================================================================
   Called from the app as POST /rest/v1/rpc/record_try with the signed-in player's token.
   - First try of the day at this position and strength: makes the row (tries 1).
   - Later tries: tries + 1, wins + 1 for a win; best_result only improves; the best-try
     figures (best_score, best_accuracy, mistakes, blunders, takebacks) are replaced only when
     the new +rating is higher; first_score and first_accuracy never change.
   - A resigned try counts as a loss with a +rating of 0.
   - Updates the daily streak on the player's first try of a new day.
   - The day must be within one day of today in UTC (covers every time zone).
   Returns the player's row after the change. */
create function public.record_try(
  p_day         date,
  p_position_id text,
  p_strength    text,
  p_result      text,                 -- 'win', 'draw' or 'loss'
  p_score       numeric,              -- +rating of this try
  p_accuracy    numeric default null, -- accuracy % of this try
  p_mistakes    integer default 0,
  p_blunders    integer default 0,
  p_takebacks   integer default 0,
  p_resigned    boolean default false
)
returns public.results
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user  uuid := auth.uid();
  v_today date := (now() at time zone 'utc')::date;
  v_row   public.results;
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

  insert into public.results as r
    (user_id, day, position_id, strength, tries, wins, best_result,
     first_score, best_score, first_accuracy, best_accuracy, mistakes, blunders, takebacks)
  values
    (v_user, p_day, p_position_id, p_strength, 1, case when p_result = 'win' then 1 else 0 end, p_result,
     p_score, p_score, p_accuracy, p_accuracy,
     coalesce(p_mistakes, 0), coalesce(p_blunders, 0), coalesce(p_takebacks, 0))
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
    updated_at    = now()
  returning * into v_row;

  -- Daily streak: +1 if the last day played was yesterday, otherwise start again at 1
  update public.profiles set
    streak          = case when streak_last_day = p_day - 1 then streak + 1 else 1 end,
    streak_last_day = p_day
  where id = v_user
    and (streak_last_day is null or streak_last_day < p_day);

  return v_row;
end;
$$;

revoke execute on function public.record_try(date, text, text, text, numeric, numeric, integer, integer, integer, boolean)
  from public, anon;
grant execute on function public.record_try(date, text, text, text, numeric, numeric, integer, integer, integer, boolean)
  to authenticated;

-- The trigger functions are only for the database itself
revoke execute on function public.handle_new_user() from public, anon, authenticated;
revoke execute on function public.profiles_before_update() from public, anon, authenticated;


/* =====================================================================
   4. ACCOUNTS MADE BEFORE THIS – give each one a profile row
   ===================================================================== */
insert into public.profiles (id, created_at)
select id, created_at from auth.users
on conflict (id) do nothing;
