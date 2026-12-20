-- playendgames+ v8.0 – player courses (design: "playendgames – player courses design"; list: "playendgames – v8.0 list")
-- Any account holder makes courses from their own positions (U) and any daily (D) or training (T)
-- position, puts them in order and shares them by link (?c=C1234567). Players do a shared course
-- (Free: one at a time; Pro and admins: a list), and can share their progress with its maker.
-- Only adds things (new tables and functions; existing functions widened with the same signatures),
-- so live v7.x keeps working.

-- 1. Tables ---------------------------------------------------------------------------------------
create table public.player_courses (
  id          text primary key check (id ~ '^C[0-9]{7}$'),
  owner       uuid not null references auth.users (id) on delete cascade,
  name        text not null check (char_length(btrim(name)) between 1 and 30),
  description text check (char_length(description) <= 200),
  by_name     text check (char_length(by_name) <= 30),                 -- "by Rob" on the shared page
  status      text not null default 'draft' check (status in ('draft', 'shared', 'hidden')),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index player_courses_owner on public.player_courses (owner);

create table public.player_course_positions (
  course_id   text not null references public.player_courses (id) on delete cascade,
  position_id text not null references public.positions (id) on delete cascade,   -- a deleted position drops out
  sort_order  integer not null,
  primary key (course_id, position_id)
);
create index player_course_positions_position on public.player_course_positions (position_id);

create table public.player_course_saves (
  user_id        uuid not null references auth.users (id) on delete cascade,
  course_id      text not null references public.player_courses (id) on delete cascade,
  added_at       timestamptz not null default now(),
  share_progress boolean not null default false,                     -- off unless the player taps Share
  primary key (user_id, course_id)
);
create index player_course_saves_course on public.player_course_saves (course_id);

-- Read and written only through the functions below
alter table public.player_courses enable row level security;
alter table public.player_course_positions enable row level security;
alter table public.player_course_saves enable row level security;
revoke all on public.player_courses, public.player_course_positions, public.player_course_saves from anon, authenticated;

-- profiles.training_course now holds an official course id or a C code: its link to training_courses goes
-- (private.course_of() checks it and falls back to King and pawn)
do $$
declare k text;
begin
  for k in select c.conname from pg_constraint c
            where c.conrelid = 'public.profiles'::regclass and c.contype = 'f'
              and c.conkey = array[(select attnum from pg_attribute where attrelid = 'public.profiles'::regclass and attname = 'training_course')]
  loop
    execute format('alter table public.profiles drop constraint %I', k);
  end loop;
end $$;

-- 2. Helpers --------------------------------------------------------------------------------------
-- Can this player see this player course? (shared, or their own unless hidden)
create or replace function private.pc_readable(code text, uid uuid)
returns boolean language sql stable security definer set search_path to '' as $$
  select exists (select 1 from public.player_courses c
                  where c.id = code and (c.status = 'shared' or (c.owner = uid and c.status <> 'hidden')))
$$;

-- The player's stage at a position, as js/favourites.js stageOf(): 0 Mastered … 4 New
create or replace function private.stage_of(uid uuid, pid text)
returns integer language sql stable security definer set search_path to '' as $$
  with x as (select coalesce(sum(r.tries), 0) as tries, coalesce(sum(r.wins), 0) as wins, private.run_of(uid, pid) as run
               from public.results r where r.user_id = uid and r.position_id = pid)
  select case when tries = 0 then 4 when run >= 3 and tries >= 4 then 0 when tries >= 3 and wins > 0 then 1
              when tries > 1 then 2 else 3 end from x
$$;

-- The most common difficulty in a player course
create or replace function private.pc_level(code text)
returns text language sql stable security definer set search_path to '' as $$
  select p.difficulty::text from public.player_course_positions cp join public.positions p on p.id = cp.position_id
   where cp.course_id = code group by p.difficulty order by count(*) desc, p.difficulty limit 1
$$;

create or replace function private.pc_new_id()
returns text language plpgsql volatile security definer set search_path to '' as $$
declare n text;
begin
  loop
    n := 'C' || lpad((('x' || substr(md5(gen_random_uuid()::text), 1, 8))::bit(32)::bigint % 10000000)::text, 7, '0');
    exit when not exists (select 1 from public.player_courses c where c.id = n);
  end loop;
  return n;
end $$;

create or replace function private.pc_owned(code text)
returns boolean language sql stable security definer set search_path to '' as $$
  select exists (select 1 from public.player_courses c where c.id = code and c.owner = auth.uid())
$$;

-- A position that may go in a course made by uid: any daily or training position, or uid's own U position
create or replace function private.pc_allowed(pid text, uid uuid)
returns boolean language sql stable security definer set search_path to '' as $$
  select exists (select 1 from public.positions p where p.id = pid
                  and (left(p.id, 1) in ('D', 'T') or (left(p.id, 1) = 'U' and p.created_by = uid)))
$$;

-- 3. The player's course: an official Live course or a player course they can see ---------------------
create or replace function private.course_of(uid uuid)
returns text language sql stable security definer set search_path to '' as $$
  select coalesce(
    (select c.id from public.profiles p join public.training_courses c on c.id = p.training_course
      where p.id = uid and c.status = 'live'),
    (select c.id from public.profiles p join public.player_courses c on c.id = p.training_course
      where p.id = uid and (c.status = 'shared' or (c.owner = uid and c.status <> 'hidden'))),
    'kp-beginner')
$$;

create or replace function private.in_my_course(uid uuid, pid text)
returns boolean language sql stable security definer set search_path to '' as $$
  select exists (select 1 from public.player_course_positions cp where cp.course_id = private.course_of(uid) and cp.position_id = pid)
$$;

-- 4. Spaced repetition for player courses (any position type, the maker's order, no level rule) -----
do $$
declare
  d text := pg_get_functiondef('private.update_review(uuid,text,date,text,numeric,boolean)'::regprocedure);
  e text := d;
begin
  e := replace(e, 'if uid is null or left(pid, 1) <> ''T'' then return; end if;',
                  'if uid is null or (left(pid, 1) <> ''T'' and not private.in_my_course(uid, pid)) then return; end if;   -- v8.0');
  if e = d then raise exception 'update_review not changed as expected'; end if;
  execute e;
end $$;

do $$
declare
  d text := pg_get_functiondef('public.record_try(date, text, text, text, numeric, numeric, integer, integer, integer, boolean, integer, integer, jsonb, boolean, boolean, boolean)'::regprocedure);
  e text := d;
begin
  e := replace(e, E'if left(p_position_id, 1) = ''T'' then\n    perform private.update_review',
                  E'if left(p_position_id, 1) = ''T'' or private.in_my_course(v_user, p_position_id) then   -- v8.0: player courses too\n    perform private.update_review');
  if e = d then raise exception 'record_try not changed as expected'; end if;
  execute e;
end $$;

create or replace function private.recommended(uid uuid, day date)
returns table(position_id text, due_on date, is_new boolean)
language plpgsql security definer set search_path to '' as $function$
declare
  lvl integer := private.player_level(uid);
  crs text := private.course_of(uid);
  pid text; due date; fresh boolean := false;
begin
  if uid is null then return; end if;

  update private.position_reviews r set status = 'learning', due_on = day, losses_in_row = 0,
         parked_until = null, updated_at = now()
   where r.user_id = uid and r.status = 'parked'
     and (r.parked_until <= day or lvl + 1 >= coalesce(private.position_level(r.position_id), 99));

  if (select count(*) from private.position_reviews r where r.user_id = uid and r.last_played_on = day) >= 3 then
    return;
  end if;

  if left(crs, 1) = 'C' then
    -- v8.0: a player course: reviews due first, then new positions in the maker's order
    select r.position_id, r.due_on into pid, due
      from private.position_reviews r join public.player_course_positions cp on cp.position_id = r.position_id and cp.course_id = crs
     where r.user_id = uid and r.status in ('learning', 'mastered') and r.due_on <= day and r.last_played_on is distinct from day
     order by r.due_on, cp.sort_order
     limit 1;
    if pid is null then
      select cp.position_id into pid from public.player_course_positions cp
       where cp.course_id = crs
         and not exists (select 1 from private.position_reviews r where r.user_id = uid and r.position_id = cp.position_id)
       order by cp.sort_order limit 1;
      fresh := pid is not null; due := day;
    end if;
  else
    select r.position_id, r.due_on into pid, due
      from private.position_reviews r join public.positions p on p.id = r.position_id
     where r.user_id = uid and r.status in ('learning', 'mastered') and r.due_on <= day
       and r.last_played_on is distinct from day and p.status = 'confirmed' and p.training_course = crs
     order by r.due_on, private.course_order(r.position_id) nulls last, p.created_at
     limit 1;
    if pid is null then
      select p.id into pid
        from public.positions p
       where left(p.id, 1) = 'T' and p.status = 'confirmed' and p.training_course = crs
         and not exists (select 1 from private.position_reviews r where r.user_id = uid and r.position_id = p.id)
       order by private.course_order(p.id) nulls last, p.title, p.id
       limit 1;
      fresh := pid is not null; due := day;
    end if;
  end if;
  if pid is null then return; end if;

  update private.position_reviews r set last_recommended_on = day
   where r.user_id = uid and r.position_id = pid;
  return query select pid, due, fresh;
end;
$function$;

create or replace function public.my_recommended_count(p_day date)
returns table(played integer, due_left integer)
language plpgsql stable security definer set search_path to '' as $function$
declare
  v_user  uuid := auth.uid();
  v_today date := (now() at time zone 'utc')::date;
  crs text;
begin
  if v_user is null then return; end if;
  if p_day is null or p_day not between v_today - 1 and v_today + 1 then p_day := v_today; end if;
  crs := private.course_of(v_user);
  if left(crs, 1) = 'C' then
    return query select
      (select count(*)::int from private.position_reviews r where r.user_id = v_user and r.last_played_on = p_day),
      (select count(*)::int from private.position_reviews r join public.player_course_positions cp on cp.position_id = r.position_id and cp.course_id = crs
        where r.user_id = v_user and r.status in ('learning', 'mastered') and r.due_on <= p_day and r.last_played_on is distinct from p_day)
      + (select count(*)::int from public.player_course_positions cp where cp.course_id = crs
          and not exists (select 1 from private.position_reviews r where r.user_id = v_user and r.position_id = cp.position_id));
    return;
  end if;
  return query select
    (select count(*)::int from private.position_reviews r where r.user_id = v_user and r.last_played_on = p_day),
    (select count(*)::int from private.position_reviews r join public.positions p on p.id = r.position_id
      where r.user_id = v_user and r.status in ('learning', 'mastered') and r.due_on <= p_day
        and r.last_played_on is distinct from p_day and p.status = 'confirmed' and p.training_course = crs)
    + (select count(*)::int from public.positions p
      where left(p.id, 1) = 'T' and p.status = 'confirmed' and p.training_course = crs
        and not exists (select 1 from private.position_reviews r where r.user_id = v_user and r.position_id = p.id));
end;
$function$;

-- 5. Courses for players: official ones plus the player's own and the shared ones they do ------------
create or replace function public.my_courses()
returns jsonb language sql stable security definer set search_path to '' as $function$
  with me as (select auth.uid() as uid),
  prog as (
    select r.position_id, sum(r.tries) as tries, sum(r.wins) as wins, private.run_of(me.uid, r.position_id) as run
      from public.results r cross join me
     where r.user_id = me.uid group by me.uid, r.position_id),
  pc as (
    select c.*, (c.owner = me.uid) as mine,
           (select s.share_progress from public.player_course_saves s where s.user_id = me.uid and s.course_id = c.id) as share
      from public.player_courses c cross join me
     where me.uid is not null and c.status <> 'hidden'
       and (c.owner = me.uid
            or (c.status = 'shared' and exists (select 1 from public.player_course_saves s where s.user_id = me.uid and s.course_id = c.id)))),
  cpos as (
    select p.training_course as course, p.id as pid, p.difficulty
      from public.positions p where left(p.id, 1) = 'T' and p.status = 'confirmed' and p.training_course is not null
    union all
    select cp.course_id, p.id, p.difficulty
      from public.player_course_positions cp join pc on pc.id = cp.course_id join public.positions p on p.id = cp.position_id),
  pos as (
    select cpos.course, cpos.difficulty,
           case when coalesce(x.tries, 0) = 0 then 4 when x.run >= 3 and x.tries >= 4 then 0
                when x.tries >= 3 and x.wins > 0 then 1 when x.tries > 1 then 2 else 3 end as stage
      from cpos left join prog x on x.position_id = cpos.pid),
  lv as (
    select course, difficulty, row_number() over (partition by course order by count(*) desc, difficulty) as n
      from pos group by course, difficulty),
  st as (
    select course, count(*) as n,
           jsonb_build_array(count(*) filter (where stage = 0), count(*) filter (where stage = 1), count(*) filter (where stage = 2),
                             count(*) filter (where stage = 3), count(*) filter (where stage = 4)) as stages
      from pos group by course)
  select jsonb_build_object(
    'current', (select case when me.uid is null then 'kp-beginner' else private.course_of(me.uid) end from me),
    'courses',
      coalesce((select jsonb_agg(jsonb_build_object(
          'id', c.id, 'name', c.name, 'description', c.description, 'status', c.status, 'kind', 'official',
          'level', (select l.difficulty from lv l where l.course = c.id and l.n = 1),
          'positions', coalesce((select st.n from st where st.course = c.id), 0),
          'stages', coalesce((select st.stages from st where st.course = c.id), '[0,0,0,0,0]'::jsonb)
        ) order by c.name)
        from public.training_courses c where c.status = 'live'), '[]'::jsonb)
      || coalesce((select jsonb_agg(jsonb_build_object(
          'id', c.id, 'name', c.name, 'description', c.description, 'status', c.status, 'kind', 'player',
          'mine', c.mine, 'by', c.by_name, 'share', coalesce(c.share, false),
          'level', (select l.difficulty from lv l where l.course = c.id and l.n = 1),
          'positions', coalesce((select st.n from st where st.course = c.id), 0),
          'stages', coalesce((select st.stages from st where st.course = c.id), '[0,0,0,0,0]'::jsonb)
        ) order by c.mine, c.name)
        from pc c), '[]'::jsonb))
$function$;

-- Same signature; a C code gives the player course's positions in the maker's order
create or replace function public.my_course_positions(p_course text)
returns table(id text, fen text, title text, theme text, difficulty public.difficulty_level, tries integer, wins integer, wins_in_row integer)
language sql stable security definer set search_path to '' as $function$
  select q.id, q.fen, q.title, q.theme, q.difficulty,
         coalesce((select sum(r.tries)::int from public.results r where r.user_id = auth.uid() and r.position_id = q.id), 0),
         coalesce((select sum(r.wins)::int from public.results r where r.user_id = auth.uid() and r.position_id = q.id), 0),
         private.run_of(auth.uid(), q.id)
    from (
      select p.id, p.fen, p.title, p.theme, p.difficulty, 0 as k, private.course_order(p.id) as o1, p.title as o2
        from public.positions p join public.training_courses c on c.id = p.training_course
       where left(p_course, 1) <> 'C' and p.training_course = p_course and left(p.id, 1) = 'T' and p.status = 'confirmed' and c.status = 'live'
      union all
      select p.id, p.fen, p.title, p.theme, p.difficulty, 1, cp.sort_order::numeric, ''
        from public.player_course_positions cp join public.positions p on p.id = cp.position_id
       where left(p_course, 1) = 'C' and cp.course_id = p_course and private.pc_readable(p_course, auth.uid())
    ) q
   order by q.o1 nulls last, q.o2, q.id
$function$;

-- A C code: a shared course (or your own). Free players keep one shared course; Pro and admins a list.
create or replace function public.set_my_course(p_course text)
returns text language plpgsql security definer set search_path to '' as $function$
declare
  v_user uuid := auth.uid();
  c public.player_courses;
  pro boolean;
begin
  if v_user is null then raise exception 'Not signed in'; end if;
  if left(p_course, 1) = 'C' then
    select * into c from public.player_courses where id = p_course;
    if c.id is null or c.status = 'hidden' or (c.status <> 'shared' and c.owner <> v_user) then
      raise exception 'That course isn''t available';
    end if;
    if c.owner <> v_user then
      pro := coalesce((select account_type in ('pro', 'admin') from public.profiles where id = v_user), false);
      if not pro then
        delete from public.player_course_saves s where s.user_id = v_user and s.course_id <> p_course
           and not exists (select 1 from public.player_courses o where o.id = s.course_id and o.owner = v_user);
      end if;
      insert into public.player_course_saves (user_id, course_id) values (v_user, p_course) on conflict do nothing;
    end if;
  elsif not exists (select 1 from public.training_courses tc where tc.id = p_course and tc.status = 'live') then
    raise exception 'That course isn''t available';
  end if;
  update public.profiles set training_course = p_course where id = v_user;
  return p_course;
end;
$function$;

-- Share your progress with the course's maker (asked on Do this course; changeable on My course)
create or replace function public.set_course_sharing(p_course text, p_share boolean)
returns boolean language plpgsql security definer set search_path to '' as $function$
declare v_user uuid := auth.uid();
begin
  if v_user is null then raise exception 'Not signed in'; end if;
  if not private.pc_readable(p_course, v_user) then raise exception 'That course isn''t available'; end if;
  if coalesce(p_share, false) and not exists (select 1 from public.profiles where id = v_user and player_name is not null) then
    raise exception 'Set a public name first';
  end if;
  insert into public.player_course_saves as s (user_id, course_id, share_progress) values (v_user, p_course, coalesce(p_share, false))
  on conflict (user_id, course_id) do update set share_progress = excluded.share_progress;
  return coalesce(p_share, false);
end;
$function$;

-- 6. The shared course page (?c=), for anyone with the link ---------------------------------------
create or replace function public.player_course(p_code text)
returns jsonb language plpgsql stable security definer set search_path to '' as $function$
declare
  v_user uuid := auth.uid();
  c public.player_courses;
  sv public.player_course_saves;
begin
  select * into c from public.player_courses where id = p_code;
  if c.id is null then return jsonb_build_object('status', 'missing'); end if;
  if c.status = 'hidden' then return jsonb_build_object('status', 'hidden'); end if;
  if c.status <> 'shared' and c.owner is distinct from v_user then return jsonb_build_object('status', 'unshared'); end if;
  select * into sv from public.player_course_saves where user_id = v_user and course_id = c.id;
  return jsonb_build_object(
    'id', c.id, 'name', c.name, 'description', c.description, 'by', c.by_name, 'status', c.status,
    'mine', c.owner = v_user, 'doing', v_user is not null and private.course_of(v_user) = c.id,
    'saved', sv.user_id is not null, 'share', coalesce(sv.share_progress, false),
    'level', private.pc_level(c.id),
    'positions', coalesce((select jsonb_agg(jsonb_build_object(
        'id', p.id, 'fen', p.fen, 'title', p.title, 'theme', p.theme, 'difficulty', p.difficulty,
        'tries', coalesce((select sum(r.tries) from public.results r where r.user_id = v_user and r.position_id = p.id), 0),
        'wins', coalesce((select sum(r.wins) from public.results r where r.user_id = v_user and r.position_id = p.id), 0),
        'wins_in_row', private.run_of(v_user, p.id)
      ) order by cp.sort_order)
      from public.player_course_positions cp join public.positions p on p.id = cp.position_id
     where cp.course_id = c.id), '[]'::jsonb));
end;
$function$;

-- 7. Making courses (owners only) -----------------------------------------------------------------
create or replace function public.my_player_courses()
returns jsonb language sql stable security definer set search_path to '' as $function$
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', c.id, 'name', c.name, 'description', c.description, 'by', c.by_name, 'status', c.status,
      'level', private.pc_level(c.id),
      'positions', (select count(*) from public.player_course_positions cp where cp.course_id = c.id),
      'fens', coalesce((select jsonb_agg(x.fen order by x.sort_order) from (
                 select p.fen, cp.sort_order from public.player_course_positions cp join public.positions p on p.id = cp.position_id
                  where cp.course_id = c.id order by cp.sort_order limit 4) x), '[]'::jsonb),
      'ids', coalesce((select jsonb_agg(cp.position_id) from public.player_course_positions cp where cp.course_id = c.id), '[]'::jsonb),
      'doing', (select count(*) from public.profiles p where p.training_course = c.id and p.id <> c.owner),
      'sharing', (select count(*) from public.player_course_saves s where s.course_id = c.id and s.share_progress and s.user_id <> c.owner)
    ) order by c.updated_at desc), '[]'::jsonb)
    from public.player_courses c where c.owner = auth.uid()
$function$;

-- New (p_id null) or change name, description and the "by" name. Returns the course's code.
create or replace function public.save_player_course(p_id text, p_name text, p_description text default null, p_by text default null)
returns text language plpgsql security definer set search_path to '' as $function$
declare v_user uuid := auth.uid(); v_id text;
begin
  if v_user is null then raise exception 'Not signed in'; end if;
  p_name := btrim(coalesce(p_name, ''));
  if char_length(p_name) not between 1 and 30 then raise exception 'A course name is 1 to 30 characters'; end if;
  p_description := nullif(btrim(coalesce(p_description, '')), '');
  if char_length(p_description) > 200 then raise exception 'A description is up to 200 characters'; end if;
  p_by := nullif(btrim(coalesce(p_by, '')), '');
  if p_id is null or p_id = '' then
    v_id := private.pc_new_id();
    insert into public.player_courses (id, owner, name, description, by_name)
    values (v_id, v_user, p_name, p_description,
            left(coalesce(p_by, (select nullif(btrim(first_name), '') from public.profiles where id = v_user)), 30));
    return v_id;
  end if;
  update public.player_courses set name = p_name, description = p_description,
         by_name = left(coalesce(p_by, by_name), 30), updated_at = now()
   where id = p_id and owner = v_user returning id into v_id;
  if v_id is null then raise exception 'That course isn''t yours'; end if;
  return v_id;
end;
$function$;

-- The whole ordered list in one call. Refuses another player's U position.
create or replace function public.set_course_positions(p_id text, p_positions text[])
returns integer language plpgsql security definer set search_path to '' as $function$
declare v_user uuid := auth.uid(); bad text;
begin
  if not private.pc_owned(p_id) then raise exception 'That course isn''t yours'; end if;
  select x into bad from unnest(coalesce(p_positions, '{}')) x where not private.pc_allowed(x, v_user) limit 1;
  if bad is not null then raise exception 'Position % can''t go in a course', bad; end if;
  delete from public.player_course_positions where course_id = p_id;
  insert into public.player_course_positions (course_id, position_id, sort_order)
  select p_id, x, min(n)::int from unnest(coalesce(p_positions, '{}')) with ordinality as t(x, n) group by x;
  update public.player_courses set updated_at = now() where id = p_id;
  return (select count(*)::int from public.player_course_positions where course_id = p_id);
end;
$function$;

-- Add (at the end) or take out one position: the Add to course sheet's ticks
create or replace function public.add_to_course(p_id text, p_position text, p_add boolean default true)
returns integer language plpgsql security definer set search_path to '' as $function$
declare v_user uuid := auth.uid();
begin
  if not private.pc_owned(p_id) then raise exception 'That course isn''t yours'; end if;
  if coalesce(p_add, true) then
    if not private.pc_allowed(p_position, v_user) then raise exception 'That position can''t go in a course'; end if;
    insert into public.player_course_positions (course_id, position_id, sort_order)
    values (p_id, p_position, coalesce((select max(sort_order) from public.player_course_positions where course_id = p_id), 0) + 1)
    on conflict do nothing;
  else
    delete from public.player_course_positions where course_id = p_id and position_id = p_position;
  end if;
  update public.player_courses set updated_at = now() where id = p_id;
  return (select count(*)::int from public.player_course_positions where course_id = p_id);
end;
$function$;

-- Share (needs 4 positions the first time) or stop sharing
create or replace function public.share_player_course(p_id text, p_share boolean)
returns text language plpgsql security definer set search_path to '' as $function$
declare c public.player_courses;
begin
  select * into c from public.player_courses where id = p_id and owner = auth.uid();
  if c.id is null then raise exception 'That course isn''t yours'; end if;
  if c.status = 'hidden' then raise exception 'This course has been hidden'; end if;
  if coalesce(p_share, false) and c.status <> 'shared'
     and (select count(*) from public.player_course_positions where course_id = p_id) < 4 then
    raise exception 'A course needs at least 4 positions to share';
  end if;
  update public.player_courses set status = case when p_share then 'shared' else 'draft' end, updated_at = now() where id = p_id;
  return case when p_share then 'shared' else 'draft' end;
end;
$function$;

create or replace function public.delete_player_course(p_id text)
returns boolean language plpgsql security definer set search_path to '' as $function$
begin
  delete from public.player_courses where id = p_id and owner = auth.uid();
  return found;
end;
$function$;

-- The Players section: only players who chose Share (and have a public name); the rest only counted
create or replace function public.course_players(p_code text)
returns jsonb language plpgsql stable security definer set search_path to '' as $function$
begin
  if not private.pc_owned(p_code) then raise exception 'That course isn''t yours'; end if;
  return jsonb_build_object(
    'players', coalesce((select jsonb_agg(x.j order by x.last desc nulls last, x.name) from (
        select pr.player_name as name,
               (select max(r.day) from public.results r join public.player_course_positions cp on cp.position_id = r.position_id and cp.course_id = p_code
                 where r.user_id = s.user_id) as last,
               jsonb_build_object(
                 'name', pr.player_name, 'avatar', pr.avatar,
                 'last', (select max(r.day) from public.results r join public.player_course_positions cp on cp.position_id = r.position_id and cp.course_id = p_code
                           where r.user_id = s.user_id),
                 'positions', coalesce((select jsonb_agg(jsonb_build_object(
                     'id', cp.position_id,
                     'tries', coalesce((select sum(r.tries) from public.results r where r.user_id = s.user_id and r.position_id = cp.position_id), 0),
                     'wins', coalesce((select sum(r.wins) from public.results r where r.user_id = s.user_id and r.position_id = cp.position_id), 0),
                     'stage', private.stage_of(s.user_id, cp.position_id)
                   ) order by cp.sort_order) from public.player_course_positions cp where cp.course_id = p_code), '[]'::jsonb)
               ) as j
          from public.player_course_saves s join public.profiles pr on pr.id = s.user_id
         where s.course_id = p_code and s.share_progress and pr.player_name is not null and s.user_id <> auth.uid()) x), '[]'::jsonb),
    'others', (select count(*) from public.player_course_saves s left join public.profiles pr on pr.id = s.user_id
                where s.course_id = p_code and s.user_id <> auth.uid() and not (s.share_progress and pr.player_name is not null)));
end;
$function$;

-- 8. Admin ----------------------------------------------------------------------------------------
create or replace function public.admin_player_courses()
returns jsonb language plpgsql stable security definer set search_path to '' as $function$
begin
  if not private.is_admin() then raise exception 'Admins only'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
      'id', c.id, 'name', c.name, 'description', c.description, 'status', c.status, 'by', c.by_name,
      'owner', coalesce(pr.player_name, pr.first_name, '–'), 'created_at', c.created_at,
      'positions', (select count(*) from public.player_course_positions cp where cp.course_id = c.id),
      'doing', (select count(*) from public.profiles p where p.training_course = c.id and p.id <> c.owner)
    ) order by c.created_at desc)
    from public.player_courses c left join public.profiles pr on pr.id = c.owner), '[]'::jsonb);
end;
$function$;

-- Hide (the link shows "This course isn't available") or show again (back to shared, or draft if under 4)
create or replace function public.admin_hide_player_course(p_id text, p_hide boolean)
returns text language plpgsql security definer set search_path to '' as $function$
declare s text;
begin
  if not private.is_admin() then raise exception 'Admins only'; end if;
  s := case when p_hide then 'hidden'
            when (select count(*) from public.player_course_positions where course_id = p_id) >= 4 then 'shared' else 'draft' end;
  update public.player_courses set status = s, updated_at = now() where id = p_id;
  return s;
end;
$function$;

-- 9. Who can call what ----------------------------------------------------------------------------
revoke all on function private.pc_readable(text, uuid), private.stage_of(uuid, text), private.pc_level(text), private.pc_new_id(),
  private.pc_owned(text), private.pc_allowed(text, uuid), private.in_my_course(uuid, text) from public, anon, authenticated;
revoke all on function public.set_course_sharing(text, boolean), public.my_player_courses(), public.save_player_course(text, text, text, text),
  public.set_course_positions(text, text[]), public.add_to_course(text, text, boolean), public.share_player_course(text, boolean),
  public.delete_player_course(text), public.course_players(text), public.admin_player_courses(), public.admin_hide_player_course(text, boolean)
  from public, anon;
grant execute on function public.set_course_sharing(text, boolean), public.my_player_courses(), public.save_player_course(text, text, text, text),
  public.set_course_positions(text, text[]), public.add_to_course(text, text, boolean), public.share_player_course(text, boolean),
  public.delete_player_course(text), public.course_players(text), public.admin_player_courses(), public.admin_hide_player_course(text, boolean)
  to authenticated, service_role;
revoke all on function public.player_course(text) from public;
grant execute on function public.player_course(text) to anon, authenticated, service_role;
