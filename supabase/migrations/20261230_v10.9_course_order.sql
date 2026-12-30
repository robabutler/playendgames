-- playendgames+ v10.9: the positions of a playendgames+ course in an order of Rob's (Add/edit course on the admin page).
-- positions.course_place: its place in its course; blank everywhere = by difficulty, as before. No existing rows change.
alter table public.positions add column if not exists course_place integer;
comment on column public.positions.course_place is 'v10.9: place in its playendgames+ course; null: after the placed ones, by difficulty';

-- Moved to another course, or out of one: its place goes (it then comes last)
create or replace function private.positions_course_place() returns trigger language plpgsql set search_path to '' as $f$
begin
  if new.training_course is distinct from old.training_course then new.course_place := null; end if;
  return new;
end $f$;
revoke all on function private.positions_course_place() from public;
drop trigger if exists positions_course_place on public.positions;
create trigger positions_course_place before update of training_course on public.positions for each row execute function private.positions_course_place();

-- Save an order (every position in it, first to last), or null to go back to difficulty order
create or replace function public.admin_order_course(p_course text, p_positions text[]) returns integer
language plpgsql security definer set search_path to '' as $f$
declare bad text; n integer;
begin
  if not private.is_admin() then raise exception 'not_admin' using detail = 'Only admins can order a course.'; end if;
  select x into bad from unnest(coalesce(p_positions, '{}')) x
   where not exists (select 1 from public.positions p where p.id = x and left(p.id, 1) = 'T' and p.training_course = p_course) limit 1;
  if bad is not null then raise exception 'not_in_course' using detail = bad || ' isn’t in this course. Reload the page and try again.'; end if;
  update public.positions p set course_place = o.n
    from (select q.id, (select min(t.i)::int from unnest(p_positions) with ordinality t(x, i) where t.x = q.id) as n
            from public.positions q where q.training_course = p_course) o
   where p.id = o.id and p.course_place is distinct from o.n;
  get diagnostics n = row_count;
  return n;
end $f$;
revoke all on function public.admin_order_course(text, text[]) from public, anon;
grant execute on function public.admin_order_course(text, text[]) to authenticated;

-- The two functions that give a course's order (Recommended, the tiles' next position and stages use private.course_positions)
do $do$
declare d text; n text;
begin
  select pg_get_functiondef('private.course_positions(text)'::regprocedure) into d;
  if position('course_place' in d) = 0 then
    n := replace(d, 'over (order by private.course_order(p.id)', 'over (order by p.course_place nulls last, private.course_order(p.id)');
    if n = d then raise exception 'course_positions: nothing replaced'; end if;
    execute n;
  end if;
  select pg_get_functiondef('public.my_course_positions(text)'::regprocedure) into d;
  if position('course_place' in d) = 0 then
    n := replace(d, '0 as k, private.course_order(p.id) as o1', '0 as k, p.course_place as o0, private.course_order(p.id) as o1');
    n := replace(n, 'p.difficulty, 1, cp.sort_order::numeric', 'p.difficulty, 1, null::integer, cp.sort_order::numeric');
    n := replace(n, 'order by q.o1 nulls last', 'order by q.o0 nulls last, q.o1 nulls last');
    if n !~ 'p\.course_place as o0' or n !~ '1, null::integer, cp\.sort_order' or n !~ 'order by q\.o0 nulls last' then raise exception 'my_course_positions: not all replaced'; end if;
    execute n;
  end if;
end $do$;
