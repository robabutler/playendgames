-- playendgames+ v6.17 – new progress stages; only Live courses for players (v6.17 list items 1 and 2)
--
-- 1. Mastered stays Mastered: position_progress.mastered_on, set by a trigger the first time wins in a row
--    reaches 3, never cleared. The functions that report progress give a mastered position at least 3 wins in
--    a row, so the app's rule "3 in a row = Mastered" still works (live v6.16 included). Positions already on 3
--    or more get today's date. my_courses' stage counts follow the new rules:
--    New 0 games · Started 1 game · Learning 2+ games · Winning 3+ games with a win · Mastered (as above).
-- 2. Courses: Live only, for admins too (my_courses, my_course_positions, set_my_course, private.course_of).
-- Only adds a column and a trigger, and replaces function bodies with the same signatures.

-- 1 ------------------------------------------------------------------------------------------------
alter table public.position_progress add column if not exists mastered_on date;
update public.position_progress set mastered_on = (now() at time zone 'utc')::date where wins_in_row >= 3 and mastered_on is null;

create or replace function private.progress_mastered()
returns trigger language plpgsql set search_path to '' as $$
begin
  if new.wins_in_row >= 3 and new.mastered_on is null then new.mastered_on := (now() at time zone 'utc')::date; end if;
  if tg_op = 'UPDATE' and old.mastered_on is not null then new.mastered_on := old.mastered_on; end if;   -- never cleared
  return new;
end;
$$;
drop trigger if exists position_progress_mastered on public.position_progress;
create trigger position_progress_mastered before insert or update on public.position_progress
  for each row execute function private.progress_mastered();

-- wins in a row as reported: at least 3 once mastered
create or replace function private.run_of(uid uuid, pid text)
returns integer language sql stable security definer set search_path to '' as $$
  select coalesce((select case when g.mastered_on is not null then greatest(g.wins_in_row, 3) else g.wins_in_row end
                     from public.position_progress g where g.user_id = uid and g.position_id = pid), 0)
$$;
revoke all on function private.run_of(uuid, text) from public, anon, authenticated;

create or replace function public.my_progress()
returns table(position_id text, tries integer, wins integer, wins_in_row integer)
language sql stable security definer set search_path to '' as $$
  select r.position_id, sum(r.tries)::integer, sum(r.wins)::integer, private.run_of(r.user_id, r.position_id)
    from public.results r
   where r.user_id = (select auth.uid())
   group by r.user_id, r.position_id
$$;

create or replace function public.my_recommended(p_day date)
returns table(id text, fen text, title text, theme text, tip text, difficulty public.difficulty_level, due_on date, is_new boolean, tries integer, wins integer, wins_in_row integer, best numeric)
language plpgsql security definer set search_path to '' as $function$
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
           (select max(r.best_score) from public.results r where r.user_id = v_user and r.position_id = p.id)
      from private.recommended(v_user, p_day) x
      join public.positions p on p.id = x.position_id;
end;
$function$;

-- 2 ------------------------------------------------------------------------------------------------
create or replace function private.course_of(uid uuid)
returns text language sql stable security definer set search_path to '' as $$
  select coalesce(
    (select c.id from public.profiles p join public.training_courses c on c.id = p.training_course
      where p.id = uid and c.status = 'live'),
    'kp-beginner')
$$;

create or replace function public.set_my_course(p_course text)
returns text language plpgsql security definer set search_path to '' as $$
declare v_user uuid := auth.uid();
begin
  if v_user is null then raise exception 'Not signed in'; end if;
  if not exists (select 1 from public.training_courses c where c.id = p_course and c.status = 'live') then
    raise exception 'That course isn''t available';
  end if;
  update public.profiles set training_course = p_course where id = v_user;
  return p_course;
end;
$$;

create or replace function public.my_courses()
returns jsonb language sql stable security definer set search_path to '' as $$
  with me as (select auth.uid() as uid),
  prog as (
    select r.position_id, sum(r.tries) as tries, sum(r.wins) as wins, private.run_of(me.uid, r.position_id) as run
      from public.results r cross join me
     where r.user_id = me.uid group by me.uid, r.position_id),
  pos as (
    select p.training_course as course, p.difficulty,
           case when coalesce(x.tries, 0) = 0 then 4 when x.run >= 3 then 0
                when x.tries >= 3 and x.wins > 0 then 1 when x.tries > 1 then 2 else 3 end as stage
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
      from public.training_courses c
     where c.status = 'live'), '[]'::jsonb))
$$;

create or replace function public.my_course_positions(p_course text)
returns table(id text, fen text, title text, theme text, difficulty public.difficulty_level, tries integer, wins integer, wins_in_row integer)
language sql stable security definer set search_path to '' as $$
  select p.id, p.fen, p.title, p.theme, p.difficulty,
         coalesce((select sum(r.tries)::int from public.results r where r.user_id = auth.uid() and r.position_id = p.id), 0),
         coalesce((select sum(r.wins)::int from public.results r where r.user_id = auth.uid() and r.position_id = p.id), 0),
         private.run_of(auth.uid(), p.id)
    from public.positions p
    join public.training_courses c on c.id = p.training_course
   where p.training_course = p_course and left(p.id, 1) = 'T' and p.status = 'confirmed' and c.status = 'live'
   order by private.course_order(p.id) nulls last, p.title, p.id
$$;
