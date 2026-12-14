-- playendgames+ v6.2 – tip flag, training courses, signed-out game counts, admin play stats
--
-- 1. results.tip_opened: the player opened the position's tip that day (v6.2 list item 3). Set by
--    record_try (new p_tip_opened); never cleared during the day. The game takes 5 off the +rating
--    of that game and every later game at the position that day.
-- 2. training_courses (id, name, description) and positions.training_course (item 4). Everyone can
--    read the courses; only admins can add or change them. admin_save_position gets p_course
--    (null: keep the course as it is; '': no course).
-- 3. anon_plays: one row per game played by a signed-out player (item 6): position, day, try,
--    result, kind of device and website or app. Nothing that identifies a person or a device.
--    Written only by record_anon_play (anyone may call it); only admins can read it.
-- 4. admin_position_stats(p_id): totals for a position's Played box on the admin page (item 9):
--    signed in, signed out and (training) recommendations. Admins only; totals, never who played.
--
-- Only adds things: live v6.0 keeps working (record_try and admin_save_position keep every
-- parameter they had, the new ones have defaults).

-- 1. tip_opened ----------------------------------------------------------------------------------
alter table public.results add column if not exists tip_opened boolean not null default false;

do $$
declare
  d text := pg_get_functiondef('public.record_try(date, text, text, text, numeric, numeric, integer, integer, integer, boolean, integer, integer, jsonb, boolean)'::regprocedure);
  e text := d;
begin
  e := replace(e, 'p_from_rec boolean DEFAULT false)', 'p_from_rec boolean DEFAULT false, p_tip_opened boolean DEFAULT false)');
  e := replace(e, 'win_moves_total, win_moves_tries, games)', 'win_moves_total, win_moves_tries, games, tip_opened)');
  e := replace(e, $q$else jsonb_build_array(jsonb_build_object('try', 1) || v_game) end)$q$,
                  $q$else jsonb_build_array(jsonb_build_object('try', 1) || v_game) end, coalesce(p_tip_opened, false))$q$);
  e := replace(e, E'updated_at    = now()\n  returning * into v_row;',
                  E'tip_opened    = r.tip_opened or excluded.tip_opened,   -- v6.2: never cleared during the day\n    updated_at    = now()\n  returning * into v_row;');
  if e = d or position('p_tip_opened boolean' in e) = 0 or position('excluded.tip_opened' in e) = 0
     or position('coalesce(p_tip_opened, false))' in e) = 0 or position('games, tip_opened)' in e) = 0 then
    raise exception 'record_try not changed as expected';
  end if;
  execute e;
end $$;
drop function public.record_try(date, text, text, text, numeric, numeric, integer, integer, integer, boolean, integer, integer, jsonb, boolean);
revoke all on function public.record_try(date, text, text, text, numeric, numeric, integer, integer, integer, boolean, integer, integer, jsonb, boolean, boolean) from public, anon;
grant execute on function public.record_try(date, text, text, text, numeric, numeric, integer, integer, integer, boolean, integer, integer, jsonb, boolean, boolean) to authenticated, service_role;

-- 2. training courses ----------------------------------------------------------------------------
create table if not exists public.training_courses (
  id          text primary key check (id ~ '^[a-z0-9-]{1,40}$'),   -- e.g. kp-beginner
  name        text not null unique check (char_length(name) between 1 and 60),
  description text check (char_length(description) <= 500),
  created_at  timestamptz not null default now()
);
comment on table public.training_courses is 'Training courses (playendgames+ v6.2): groups of training positions, e.g. King and pawn beginner.';
alter table public.training_courses enable row level security;
drop policy if exists "Everyone can read courses" on public.training_courses;
create policy "Everyone can read courses" on public.training_courses for select to anon, authenticated using (true);
drop policy if exists "Admins can add courses" on public.training_courses;
create policy "Admins can add courses" on public.training_courses for insert to authenticated with check ((select private.is_admin()));
drop policy if exists "Admins can change courses" on public.training_courses;
create policy "Admins can change courses" on public.training_courses for update to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));
drop policy if exists "Admins can delete courses" on public.training_courses;
create policy "Admins can delete courses" on public.training_courses for delete to authenticated using ((select private.is_admin()));
grant select on public.training_courses to anon, authenticated;
grant insert, update, delete on public.training_courses to authenticated;

alter table public.positions add column if not exists training_course text
  references public.training_courses (id) on update cascade on delete set null;
create index if not exists positions_training_course on public.positions (training_course);

do $$
declare
  d text := pg_get_functiondef('public.admin_save_position(text, text, text, date, text, numeric, text, text, text, text, text, text, text)'::regprocedure);
  e text := d;
begin
  e := replace(e, 'p_status text DEFAULT NULL::text)', 'p_status text DEFAULT NULL::text, p_course text DEFAULT NULL::text)');
  e := replace(e, E'theme, tip, status)\n', E'theme, tip, status, training_course)\n');
  e := replace(e, $q$coalesce(st, 'confirmed'))$q$,
                  $q$coalesce(st, 'confirmed'), case when training then nullif(btrim(p_course), '') end)$q$);
  e := replace(e, 'status      = coalesce(st, p.status)',
                  E'status      = coalesce(st, p.status),\n      training_course = case when not training then null when p_course is null then p.training_course else nullif(btrim(p_course), '''') end   -- v6.2');
  if e = d or position('p_course text DEFAULT' in e) = 0 or position('status, training_course)' in e) = 0
     or position('nullif(btrim(p_course), '''') end)' in e) = 0 or position('training_course = case' in e) = 0 then
    raise exception 'admin_save_position not changed as expected';
  end if;
  execute e;
end $$;
drop function public.admin_save_position(text, text, text, date, text, numeric, text, text, text, text, text, text, text);
revoke all on function public.admin_save_position(text, text, text, date, text, numeric, text, text, text, text, text, text, text, text) from public, anon;
grant execute on function public.admin_save_position(text, text, text, date, text, numeric, text, text, text, text, text, text, text, text) to authenticated, service_role;

-- 3. games played by signed-out players ----------------------------------------------------------
create table if not exists public.anon_plays (
  id          bigint generated always as identity primary key,
  position_id text not null,
  day         date not null,                                            -- the player's local day
  try         integer not null check (try between 1 and 999),           -- 1: the first try that day on that device
  result      text not null check (result in ('win', 'draw', 'loss')),  -- a resignation is a loss
  device      text not null check (device in ('phone', 'tablet', 'computer')),
  platform    text not null check (platform in ('website', 'ios-app', 'android-app')),
  played_at   timestamptz not null default now()
);
comment on table public.anon_plays is 'One row per game played by a signed-out player (playendgames+ v6.2). Anonymous: no person or device. Written only by record_anon_play.';
create index if not exists anon_plays_position_day on public.anon_plays (position_id, day);
alter table public.anon_plays enable row level security;
drop policy if exists "Admins can read signed-out plays" on public.anon_plays;
create policy "Admins can read signed-out plays" on public.anon_plays for select to authenticated using ((select private.is_admin()));
revoke all on public.anon_plays from anon, authenticated;
grant select on public.anon_plays to authenticated;

create or replace function public.record_anon_play(p_position_id text, p_day date, p_try integer, p_result text,
                                                   p_device text, p_platform text default 'website')
returns void language plpgsql security definer set search_path to '' as $$
declare v_today date := (now() at time zone 'utc')::date;
begin
  if p_day is null or p_day not between v_today - 1 and v_today + 1 then return; end if;
  if p_try is null or p_try not between 1 and 999 then return; end if;
  if p_result not in ('win', 'draw', 'loss') or p_device not in ('phone', 'tablet', 'computer')
     or coalesce(p_platform, 'website') not in ('website', 'ios-app', 'android-app') then return; end if;
  if not exists (select 1 from public.positions p where p.id = p_position_id) then return; end if;
  insert into public.anon_plays (position_id, day, try, result, device, platform)
  values (p_position_id, p_day, p_try, p_result, p_device, coalesce(p_platform, 'website'));
end;
$$;
revoke all on function public.record_anon_play(text, date, integer, text, text, text) from public;
grant execute on function public.record_anon_play(text, date, integer, text, text, text) to anon, authenticated, service_role;

-- 4. admin play stats -----------------------------------------------------------------------------
create or replace function public.admin_position_stats(p_id text)
returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare
  d date;
  out jsonb;
  signed_in jsonb;
  signed_out jsonb;
begin
  if not private.is_admin() then
    raise exception 'not_admin' using detail = 'Only admins can see play stats.';
  end if;
  select p.daily_date into d from public.positions p where p.id = p_id;

  select jsonb_build_object(
    'all', (select jsonb_build_object(
              'players', count(distinct r.user_id), 'games', coalesce(sum(r.tries), 0), 'wins', coalesce(sum(r.wins), 0),
              'rows', count(*), 'first_won', count(*) filter (where r.first_won),
              'avg_best', round(avg(r.best_score), 1), 'tip_opened', count(distinct r.user_id) filter (where r.tip_opened))
            from public.results r where r.position_id = p_id),
    'day', case when d is null then null else (select jsonb_build_object(
              'players', count(distinct r.user_id), 'games', coalesce(sum(r.tries), 0), 'wins', coalesce(sum(r.wins), 0),
              'rows', count(*), 'first_won', count(*) filter (where r.first_won),
              'avg_best', round(avg(r.best_score), 1), 'tip_opened', count(distinct r.user_id) filter (where r.tip_opened))
            from public.results r where r.position_id = p_id and r.day = d) end)
  into signed_in;

  select jsonb_build_object(
    'all', (select jsonb_build_object('games', count(*), 'devices', count(*) filter (where a.try = 1),
              'wins', count(*) filter (where a.result = 'win'),
              'phone', count(*) filter (where a.device = 'phone'), 'tablet', count(*) filter (where a.device = 'tablet'),
              'computer', count(*) filter (where a.device = 'computer'),
              'website', count(*) filter (where a.platform = 'website'), 'ios_app', count(*) filter (where a.platform = 'ios-app'),
              'android_app', count(*) filter (where a.platform = 'android-app'))
            from public.anon_plays a where a.position_id = p_id),
    'day', case when d is null then null else (select jsonb_build_object('games', count(*), 'devices', count(*) filter (where a.try = 1),
              'wins', count(*) filter (where a.result = 'win'),
              'phone', count(*) filter (where a.device = 'phone'), 'tablet', count(*) filter (where a.device = 'tablet'),
              'computer', count(*) filter (where a.device = 'computer'),
              'website', count(*) filter (where a.platform = 'website'), 'ios_app', count(*) filter (where a.platform = 'ios-app'),
              'android_app', count(*) filter (where a.platform = 'android-app'))
            from public.anon_plays a where a.position_id = p_id and a.day = d) end)
  into signed_out;

  out := jsonb_build_object('daily_date', d, 'signed_in', signed_in, 'signed_out', signed_out);
  if left(p_id, 1) = 'T' then
    out := out || jsonb_build_object('training', (select jsonb_build_object(
      'recommended', count(*) filter (where v.last_recommended_on is not null),
      'from_tile', coalesce(sum(v.played_from_recommended), 0),
      'mastered', count(*) filter (where v.status = 'mastered'))
      from private.position_reviews v where v.position_id = p_id));
  end if;
  return out;
end;
$$;
revoke all on function public.admin_position_stats(text) from public, anon;
grant execute on function public.admin_position_stats(text) to authenticated, service_role;
