-- playendgames+ v6.16 – players follow a course (v6.16 list items 1 and 2)
--
-- 1. profiles.training_course: the course the player is doing. null = the default, King and pawn beginner.
--    A course that is deleted or no longer Live counts as the default too (private.course_of).
-- 2. set_my_course(p_course): choose a Live course (admins may choose any).
-- 3. my_courses(): the courses a player can see (Live ones; every one for admins) with, for each, its
--    level, number of positions and how many of them are at each stage for this player, and which is theirs.
-- 4. my_course_positions(p_course): a course's positions in course order, with this player's tries, wins
--    and wins in a row (the app works out each stage as the tile ring does). Course order: the unrounded
--    difficulty (weighted − 1.6) × 1.5 from position_ratings, easiest first, then title; not rated yet last.
--    The difficulty number itself is not returned (it stays private).
-- 5. private.recommended: from the player's course only, reviews first as before, then new positions in course
--    order (the course is the player's choice, so no level limit inside it). Still at most 3 a day.
-- Only confirmed positions count, as for Recommended.
-- Only adds things (and replaces private.recommended): live v6.15 keeps working.

-- 1 ------------------------------------------------------------------------------------------------
alter table public.profiles add column if not exists training_course text references public.training_courses(id) on update cascade on delete set null;

create or replace function private.course_of(uid uuid)
returns text language sql stable security definer set search_path to '' as $$
  select coalesce(
    (select c.id from public.profiles p join public.training_courses c on c.id = p.training_course
      where p.id = uid and (c.status = 'live' or p.account_type = 'admin')),
    'kp-beginner')
$$;
revoke all on function private.course_of(uuid) from public, anon, authenticated;

-- the order of a course's positions: unrounded difficulty, then title (not rated yet last)
create or replace function private.course_order(pid text)
returns numeric language sql stable security definer set search_path to '' as $$
  select (g.weighted - 1.6) * 1.5 from public.position_ratings g join public.positions p on p.id = g.position_id and p.fen = g.fen
   where g.position_id = pid
$$;
revoke all on function private.course_order(text) from public, anon, authenticated;

-- 2 ------------------------------------------------------------------------------------------------
create or replace function public.set_my_course(p_course text)
returns text language plpgsql security definer set search_path to '' as $$
declare v_user uuid := auth.uid();
begin
  if v_user is null then raise exception 'Not signed in'; end if;
  if not exists (select 1 from public.training_courses c where c.id = p_course
                 and (c.status = 'live' or exists (select 1 from public.profiles a where a.id = v_user and a.account_type = 'admin'))) then
    raise exception 'That course isn''t available';
  end if;
  update public.profiles set training_course = p_course where id = v_user;
  return p_course;
end;
$$;
revoke all on function public.set_my_course(text) from public, anon;
grant execute on function public.set_my_course(text) to authenticated, service_role;

-- 3 ------------------------------------------------------------------------------------------------
create or replace function public.my_courses()
returns jsonb language sql stable security definer set search_path to '' as $$
  with me as (select auth.uid() as uid,
                     coalesce((select account_type = 'admin' from public.profiles where id = auth.uid()), false) as admin),
  prog as (
    select r.position_id, sum(r.tries) as tries, sum(r.wins) as wins, coalesce(max(g.wins_in_row), 0) as run
      from public.results r cross join me
      left join public.position_progress g on g.user_id = r.user_id and g.position_id = r.position_id
     where r.user_id = me.uid group by r.position_id),
  pos as (
    select p.training_course as course, p.difficulty,
           case when coalesce(x.tries, 0) = 0 then 4 when x.run >= 3 then 0 when x.wins > 0 then 1 when x.tries > 1 then 2 else 3 end as stage
      from public.positions p left join prog x on x.position_id = p.id
     where left(p.id, 1) = 'T' and p.status = 'confirmed' and p.training_course is not null),
  lv as (
    select course, difficulty, row_number() over (partition by course order by count(*) desc, difficulty) as n
      from pos group by course, difficulty)
  select jsonb_build_object(
    'current', (select case when me.uid is null then 'kp-beginner' else private.course_of(me.uid) end from me),
    'courses', coalesce((select jsonb_agg(jsonb_build_object(
        'id', c.id, 'name', c.name, 'description', c.description, 'status', c.status,
        'level', (select l.difficulty from lv l where l.course = c.id and l.n = 1),
        'positions', (select count(*) from pos where pos.course = c.id),
        'stages', jsonb_build_array(
          (select count(*) from pos where pos.course = c.id and stage = 0), (select count(*) from pos where pos.course = c.id and stage = 1),
          (select count(*) from pos where pos.course = c.id and stage = 2), (select count(*) from pos where pos.course = c.id and stage = 3),
          (select count(*) from pos where pos.course = c.id and stage = 4))
      ) order by c.name)
      from public.training_courses c cross join me
     where c.status = 'live' or me.admin), '[]'::jsonb))
$$;
revoke all on function public.my_courses() from public;
grant execute on function public.my_courses() to anon, authenticated, service_role;

-- 4 ------------------------------------------------------------------------------------------------
create or replace function public.my_course_positions(p_course text)
returns table(id text, fen text, title text, theme text, difficulty public.difficulty_level, tries integer, wins integer, wins_in_row integer)
language sql stable security definer set search_path to '' as $$
  select p.id, p.fen, p.title, p.theme, p.difficulty,
         coalesce((select sum(r.tries)::int from public.results r where r.user_id = auth.uid() and r.position_id = p.id), 0),
         coalesce((select sum(r.wins)::int from public.results r where r.user_id = auth.uid() and r.position_id = p.id), 0),
         coalesce((select g.wins_in_row from public.position_progress g where g.user_id = auth.uid() and g.position_id = p.id), 0)
    from public.positions p
    join public.training_courses c on c.id = p.training_course
   where p.training_course = p_course and left(p.id, 1) = 'T' and p.status = 'confirmed'
     and (c.status = 'live' or exists (select 1 from public.profiles a where a.id = auth.uid() and a.account_type = 'admin'))
   order by private.course_order(p.id) nulls last, p.title, p.id
$$;
revoke all on function public.my_course_positions(text) from public;
grant execute on function public.my_course_positions(text) to anon, authenticated, service_role;

-- 5 ------------------------------------------------------------------------------------------------
create or replace function private.recommended(uid uuid, day date)
returns table(position_id text, due_on date, is_new boolean)
language plpgsql security definer set search_path to '' as $function$
declare
  lvl integer := private.player_level(uid);
  crs text := private.course_of(uid);   -- v6.16: only the player's course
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
  if pid is null then return; end if;

  update private.position_reviews r set last_recommended_on = day
   where r.user_id = uid and r.position_id = pid;
  return query select pid, due, fresh;
end;
$function$;

