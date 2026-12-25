-- playendgames+ v9.2: hearts on courses (Rob, 25 December 2026)
-- A player hearts any number of courses (Free: one shared course at a time). Each hearted course has a tile in
-- My endgames, and Recommended picks from all of them, most overdue first; with none hearted, from King and pawn
-- beginner. Only adds things: v9.1 on live keeps working (its Do this course also adds the heart).

create table if not exists private.course_hearts (
  user_id   uuid not null references auth.users(id) on delete cascade,
  course_id text not null,   -- a training_courses id or a player_courses id (C1234567)
  added_at  timestamptz not null default now(),
  primary key (user_id, course_id)
);
create index if not exists course_hearts_course on private.course_hearts (course_id);
alter table private.course_hearts enable row level security;
revoke all on private.course_hearts from public, anon, authenticated;

-- Everyone's course so far starts hearted
insert into private.course_hearts (user_id, course_id)
select p.id, private.course_of(p.id) from public.profiles p
on conflict do nothing;

-- A player's hearted courses that they can still see
create or replace function private.hearted(uid uuid) returns table(course_id text, added_at timestamptz)
language sql stable security definer set search_path to '' as $$
  select h.course_id, h.added_at from private.course_hearts h
   where h.user_id = uid
     and (exists (select 1 from public.training_courses c where c.id = h.course_id and c.status = 'live')
          or private.pc_readable(h.course_id, uid))
$$;
-- … or King and pawn beginner with none
create or replace function private.rec_courses(uid uuid) returns table(course_id text, added_at timestamptz)
language sql stable security definer set search_path to '' as $$
  select h.course_id, h.added_at from private.hearted(uid) h
  union all
  select 'kp-beginner', null::timestamptz where not exists (select 1 from private.hearted(uid))
$$;
-- A course's positions in its order
create or replace function private.course_positions(cid text) returns table(position_id text, ord integer)
language sql stable security definer set search_path to '' as $$
  select p.id, (row_number() over (order by private.course_order(p.id) nulls last, p.title, p.id))::int
    from public.positions p
   where left(cid, 1) <> 'C' and p.training_course = cid and left(p.id, 1) = 'T' and p.status = 'confirmed'
  union all
  select cp.position_id, cp.sort_order from public.player_course_positions cp where left(cid, 1) = 'C' and cp.course_id = cid
$$;

-- In any of the player's hearted courses (record_try keeps the practice schedule for these; training positions always)
create or replace function private.in_my_course(uid uuid, pid text) returns boolean
language sql stable security definer set search_path to '' as $$
  select exists (select 1 from public.player_course_positions cp join private.hearted(uid) h on h.course_id = cp.course_id where cp.position_id = pid)
$$;

-- The position to recommend, and the course it comes from: the most overdue in any hearted course, then one not
-- played yet, from the course that has waited longest for a new one
create or replace function private.recommended_from(uid uuid, day date)
returns table(position_id text, due_on date, is_new boolean, course_id text)
language plpgsql security definer set search_path to '' as $$
declare
  lvl integer := private.player_level(uid);
  pid text; due date; crs text; fresh boolean := false;
begin
  if uid is null then return; end if;

  update private.position_reviews r set status = 'learning', due_on = day, losses_in_row = 0,
         parked_until = null, updated_at = now()
   where r.user_id = uid and r.status = 'parked'
     and (r.parked_until <= day or lvl + 1 >= coalesce(private.position_level(r.position_id), 99));

  if (select count(*) from private.position_reviews r where r.user_id = uid and r.last_played_on = day) >= 3 then
    return;
  end if;

  select r.position_id, r.due_on, c.course_id into pid, due, crs
    from private.rec_courses(uid) c
    cross join lateral private.course_positions(c.course_id) o
    join private.position_reviews r on r.user_id = uid and r.position_id = o.position_id
   where r.status in ('learning', 'mastered') and r.due_on <= day and r.last_played_on is distinct from day
   order by r.due_on, c.added_at desc nulls last, o.ord
   limit 1;

  if pid is null then
    with pos as (
      select c.course_id, c.added_at, o.position_id, o.ord, r.created_at as seen
        from private.rec_courses(uid) c
        cross join lateral private.course_positions(c.course_id) o
        left join private.position_reviews r on r.user_id = uid and r.position_id = o.position_id),
    last as (select x.course_id, max(x.seen) as seen from pos x group by x.course_id)
    select x.position_id, x.course_id into pid, crs
      from pos x join last l on l.course_id = x.course_id
     where x.seen is null
     order by l.seen nulls first, x.added_at desc nulls last, x.ord
     limit 1;
    fresh := pid is not null; due := day;
  end if;
  if pid is null then return; end if;

  update private.position_reviews r set last_recommended_on = day
   where r.user_id = uid and r.position_id = pid;
  return query select pid, due, fresh, crs;
end;
$$;
create or replace function private.recommended(uid uuid, day date)
returns table(position_id text, due_on date, is_new boolean)
language sql security definer set search_path to '' as $$
  select x.position_id, x.due_on, x.is_new from private.recommended_from(uid, day) x
$$;

-- my_recommended also says which course (a new column, so it is made again)
drop function if exists public.my_recommended(date);
create function public.my_recommended(p_day date)
returns table(id text, fen text, title text, theme text, tip text, difficulty public.difficulty_level, due_on date, is_new boolean,
              tries integer, wins integer, wins_in_row integer, best numeric, course text)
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
           private.run_of(v_user, p.id),
           (select max(r.best_score) from public.results r where r.user_id = v_user and r.position_id = p.id),
           x.course_id
      from private.recommended_from(v_user, p_day) x
      join public.positions p on p.id = x.position_id;
end;
$$;

create or replace function public.my_recommended_count(p_day date) returns table(played integer, due_left integer)
language plpgsql stable security definer set search_path to '' as $$
declare
  v_user  uuid := auth.uid();
  v_today date := (now() at time zone 'utc')::date;
begin
  if v_user is null then return; end if;
  if p_day is null or p_day not between v_today - 1 and v_today + 1 then p_day := v_today; end if;
  return query select
    (select count(*)::int from private.position_reviews r where r.user_id = v_user and r.last_played_on = p_day),
    (select count(distinct o.position_id)::int
       from private.rec_courses(v_user) c
       cross join lateral private.course_positions(c.course_id) o
       left join private.position_reviews r on r.user_id = v_user and r.position_id = o.position_id
      where r.user_id is null
         or (r.status in ('learning', 'mastered') and r.due_on <= p_day and r.last_played_on is distinct from p_day));
end;
$$;

-- Heart a course, or take the heart off (progress is kept). A Free player already doing another player's course gets
-- {"hearted": false, "swap": {id, name}} back, and calls again with p_swap to change over
create or replace function public.heart_course(p_course text, p_on boolean, p_swap boolean default false) returns jsonb
language plpgsql security definer set search_path to '' as $$
declare
  v_user uuid := auth.uid();
  c public.player_courses;
  o record;
begin
  if v_user is null then raise exception 'Not signed in'; end if;
  if not coalesce(p_on, true) then
    delete from private.course_hearts h where h.user_id = v_user and h.course_id = p_course;
    update public.profiles set training_course = (select h.course_id from private.hearted(v_user) h order by h.added_at desc limit 1) where id = v_user;
    return jsonb_build_object('hearted', false);
  end if;
  if left(p_course, 1) = 'C' then
    select * into c from public.player_courses where id = p_course;
    if c.id is null or not private.pc_readable(p_course, v_user) then raise exception 'That course isn''t available'; end if;
    if c.owner <> v_user and not c.official then
      if not coalesce((select account_type in ('pro', 'admin') from public.profiles where id = v_user), false) then
        select x.id, x.name into o from public.player_course_saves s join public.player_courses x on x.id = s.course_id
         where s.user_id = v_user and s.course_id <> p_course and x.owner <> v_user and not x.official and x.status = 'shared'
         order by exists (select 1 from private.course_hearts h where h.user_id = v_user and h.course_id = x.id) desc, s.added_at desc limit 1;
        if o.id is not null and not coalesce(p_swap, false) then
          return jsonb_build_object('hearted', false, 'swap', jsonb_build_object('id', o.id, 'name', o.name));
        end if;
      end if;
    end if;
  elsif not exists (select 1 from public.training_courses tc where tc.id = p_course and tc.status = 'live') then
    raise exception 'That course isn''t available';
  end if;
  perform public.set_my_course(p_course);
  return jsonb_build_object('hearted', true);
end;
$$;

-- Do this course (v9.1 and before, and what heart_course ends with): as it was, and the heart
create or replace function public.set_my_course(p_course text) returns text
language plpgsql security definer set search_path to '' as $$
declare
  v_user uuid := auth.uid();
  c public.player_courses;
  pro boolean;
begin
  if v_user is null then raise exception 'Not signed in'; end if;
  if left(p_course, 1) = 'C' then
    select * into c from public.player_courses where id = p_course;
    if c.id is null or c.status = 'hidden' or (c.status <> 'shared' and not c.official and c.owner <> v_user) then
      raise exception 'That course isn''t available';
    end if;
    if c.owner <> v_user and not c.official then
      pro := coalesce((select account_type in ('pro', 'admin') from public.profiles where id = v_user), false);
      if not pro then   -- one shared course at a time
        delete from private.course_hearts h using public.player_courses o
         where h.user_id = v_user and h.course_id = o.id and o.id <> p_course and o.owner <> v_user and not o.official;
        delete from public.player_course_saves s where s.user_id = v_user and s.course_id <> p_course
           and not exists (select 1 from public.player_courses o where o.id = s.course_id and (o.owner = v_user or o.official));
      end if;
      insert into public.player_course_saves (user_id, course_id) values (v_user, p_course) on conflict do nothing;
    end if;
  elsif not exists (select 1 from public.training_courses tc where tc.id = p_course and tc.status = 'live') then
    raise exception 'That course isn''t available';
  end if;
  insert into private.course_hearts (user_id, course_id) values (v_user, p_course) on conflict do nothing;
  update public.profiles set training_course = p_course where id = v_user;
  return p_course;
end;
$$;

create or replace function public.delete_player_course(p_id text) returns boolean
language plpgsql security definer set search_path to '' as $$
begin
  delete from public.player_courses where id = p_id and owner = auth.uid();
  if not found then return false; end if;
  delete from private.course_hearts where course_id = p_id;
  return true;
end;
$$;

-- my_courses: also 'hearted', 'hearted_at' and, for a hearted course, 'next': the first position in its order not
-- mastered yet (null once all are)
do $do$
declare d text; n text;
begin
  d := pg_get_functiondef('public.my_courses()'::regprocedure);
  if d not like '%hearted%' then
    n := replace(d, 'with me as (select auth.uid() as uid),', 'with me as (select auth.uid() as uid),
  hearts as (select h.course_id, h.added_at from me cross join lateral private.hearted(me.uid) h),');
    n := replace(n, 'select cpos.course, cpos.difficulty, coalesce(x.tries, 0) as tries,', 'select cpos.course, cpos.pid, cpos.difficulty, coalesce(x.tries, 0) as tries,');
    n := replace(n, 'from pos group by course)' || E'\n' || '  select jsonb_build_object(', 'from pos group by course),
  nx as (
    select h.course_id, (select jsonb_build_object(''id'', p.id, ''fen'', p.fen, ''title'', p.title)
                           from private.course_positions(h.course_id) o join pos on pos.course = h.course_id and pos.pid = o.position_id
                           join public.positions p on p.id = o.position_id
                          where pos.stage <> 0 order by o.ord limit 1) as pos
      from hearts h)
  select jsonb_build_object(');
    n := replace(n, '''games'', coalesce((select st.games from st where st.course = c.id), 0),', '''games'', coalesce((select st.games from st where st.course = c.id), 0),
          ''hearted'', exists (select 1 from hearts h where h.course_id = c.id),
          ''hearted_at'', (select h.added_at from hearts h where h.course_id = c.id),
          ''next'', (select nx.pos from nx where nx.course_id = c.id),');
    if n not like '%hearts as%' or n not like '%cpos.pid, cpos.difficulty, coalesce%' or n not like '%nx as (%' or n not like '%''hearted_at''%' then raise exception 'my_courses not as expected'; end if;
    execute n;
  end if;
  -- who is doing a course: those with its heart
  foreach d in array array['public.my_player_courses()', 'public.admin_player_courses()'] loop
    n := pg_get_functiondef(d::regprocedure);
    if n not like '%course_hearts%' then
      n := replace(n, '(select count(*) from public.profiles p where p.training_course = c.id and p.id <> c.owner)',
                      '(select count(*) from private.course_hearts h where h.course_id = c.id and h.user_id <> c.owner)');
      n := replace(n, 's.course_id = c.id and s.share_progress and s.user_id <> c.owner)',
                      's.course_id = c.id and s.share_progress and s.user_id <> c.owner and exists (select 1 from private.course_hearts h where h.course_id = c.id and h.user_id = s.user_id))');
      if n not like '%course_hearts%' then raise exception '% not as expected', d; end if;
      execute n;
    end if;
  end loop;
  n := pg_get_functiondef('public.course_players(text)'::regprocedure);
  if n not like '%course_hearts%' then
    n := replace(n, 's.course_id = p_code and', 'exists (select 1 from private.course_hearts h where h.course_id = p_code and h.user_id = s.user_id) and s.course_id = p_code and');
    if n not like '%course_hearts%' then raise exception 'course_players not as expected'; end if;
    execute n;
  end if;
  n := pg_get_functiondef('public.player_course(text)'::regprocedure);
  if n not like '%hearted%' then
    n := replace(n, 'private.course_of(v_user) = c.id', 'exists (select 1 from private.hearted(v_user) h where h.course_id = c.id)');
    if n not like '%hearted%' then raise exception 'player_course not as expected'; end if;
    execute n;
  end if;
end $do$;

revoke all on function private.hearted(uuid), private.rec_courses(uuid), private.course_positions(text), private.recommended_from(uuid, date) from public, anon, authenticated;
revoke all on function public.my_recommended(date), public.heart_course(text, boolean, boolean) from public, anon;
grant execute on function public.my_recommended(date), public.heart_course(text, boolean, boolean) to authenticated, service_role;
