-- playendgames+ v7.0 – Mastered needs at least 4 games (v6.22 list item 7, Rob 19 December 2026)
--
-- Mastered: played at least 4 times and won 3 times in a row; it stays Mastered after a later loss.
-- 1. The trigger sets position_progress.mastered_on only when wins in a row reaches 3 AND the player has
--    played the position at least 4 times (results, which record_try writes before position_progress).
-- 2. Positions already Mastered with fewer than 4 games drop back (Rob): their mastered_on is cleared.
-- 3. my_courses' stage counts: Mastered needs 4 games too. The app's stageOf does the same, from tries.
-- Only replaces a trigger function and a function body (same signatures); live v6.21 keeps working.

-- 1 ------------------------------------------------------------------------------------------------
create or replace function private.progress_mastered()
returns trigger language plpgsql set search_path to '' as $$
begin
  if tg_op = 'UPDATE' and old.mastered_on is not null then new.mastered_on := old.mastered_on; return new; end if;   -- never cleared
  if new.wins_in_row >= 3 and new.mastered_on is null
     and coalesce((select sum(r.tries) from public.results r
                    where r.user_id = new.user_id and r.position_id = new.position_id), 0) >= 4 then
    new.mastered_on := (now() at time zone 'utc')::date;
  end if;
  return new;
end;
$$;

-- 2 ------------------------------------------------------------------------------------------------
alter table public.position_progress disable trigger position_progress_mastered;
update public.position_progress g set mastered_on = null
 where g.mastered_on is not null
   and coalesce((select sum(r.tries) from public.results r
                  where r.user_id = g.user_id and r.position_id = g.position_id), 0) < 4;
alter table public.position_progress enable trigger position_progress_mastered;

-- 3 ------------------------------------------------------------------------------------------------
create or replace function public.my_courses()
returns jsonb language sql stable security definer set search_path to '' as $$
  with me as (select auth.uid() as uid),
  prog as (
    select r.position_id, sum(r.tries) as tries, sum(r.wins) as wins, private.run_of(me.uid, r.position_id) as run
      from public.results r cross join me
     where r.user_id = me.uid group by me.uid, r.position_id),
  pos as (
    select p.training_course as course, p.difficulty,
           case when coalesce(x.tries, 0) = 0 then 4 when x.run >= 3 and x.tries >= 4 then 0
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
