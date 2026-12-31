-- playendgames+ v10.11
-- 1. Tip checked (admin page): positions.tip_checked_at, when an admin marked the tip as checked; null: not checked.
--    The database clears it whenever the tip's words or the pieces change, whoever changes them.
alter table public.positions add column if not exists tip_checked_at timestamptz;
comment on column public.positions.tip_checked_at is 'v10.11: when an admin checked the tip; null: not checked. Cleared when the tip or the pieces change';

create or replace function private.positions_tip_checked() returns trigger language plpgsql set search_path to '' as $f$
begin
  if tg_op = 'INSERT' then new.tip_checked_at := null;
  elsif new.tip is distinct from old.tip or new.fen is distinct from old.fen then new.tip_checked_at := null;
  end if;
  return new;
end $f$;
revoke all on function private.positions_tip_checked() from public;

-- Daily positions whose day has come start as checked (Rob, 30 December 2026). Only the first time this runs
do $do$
begin
  if not exists (select 1 from pg_trigger where tgname = 'positions_tip_checked' and tgrelid = 'public.positions'::regclass) then
    update public.positions set tip_checked_at = now()
     where left(id, 1) = 'D' and daily_date <= public.puzzle_today() and coalesce(btrim(tip), '') <> '';
  end if;
end $do$;
drop trigger if exists positions_tip_checked on public.positions;
create trigger positions_tip_checked before insert or update on public.positions for each row execute function private.positions_tip_checked();

-- p_tip: the words the admin was looking at, so a tip changed meanwhile isn't marked unseen
create or replace function public.admin_check_tip(p_id text, p_on boolean, p_tip text) returns public.positions
language plpgsql security definer set search_path to '' as $f$
declare r public.positions;
begin
  if not private.is_admin() then raise exception 'not_admin' using detail = 'Only admins can check tips.'; end if;
  select * into r from public.positions p where p.id = p_id and left(p.id, 1) in ('D', 'T') for update;
  if r.id is null then raise exception 'not_found' using detail = 'That position wasn’t found.'; end if;
  if p_on then
    if coalesce(btrim(r.tip), '') = '' then raise exception 'no_tip' using detail = 'This position has no tip to check.'; end if;
    if btrim(r.tip) is distinct from btrim(coalesce(p_tip, '')) then
      raise exception 'tip_changed' using detail = 'The tip has changed since you opened this page. Reload it and read the tip again.';
    end if;
  end if;
  update public.positions set tip_checked_at = case when p_on then now() end where id = p_id returning * into r;
  return r;
end $f$;
revoke all on function public.admin_check_tip(text, boolean, text) from public, anon;
grant execute on function public.admin_check_tip(text, boolean, text) to authenticated;

-- 2. The playendgames+ courses in an order of Rob's: training_courses.place; null (as all start): after the placed ones, by name
alter table public.training_courses add column if not exists place integer;
comment on column public.training_courses.place is 'v10.11: place in the list of playendgames+ courses; null: after the placed ones, A to Z';

-- Save an order (every course, first to last), or null to go back to A to Z
create or replace function public.admin_order_courses(p_courses text[]) returns integer
language plpgsql security definer set search_path to '' as $f$
declare bad text; n integer;
begin
  if not private.is_admin() then raise exception 'not_admin' using detail = 'Only admins can order the courses.'; end if;
  select x into bad from unnest(coalesce(p_courses, '{}')) x where not exists (select 1 from public.training_courses c where c.id = x) limit 1;
  if bad is not null then raise exception 'not_found' using detail = 'One of these courses has gone. Reload the page and try again.'; end if;
  update public.training_courses c set place = o.n
    from (select q.id, (select min(t.i)::int from unnest(p_courses) with ordinality t(x, i) where t.x = q.id) as n from public.training_courses q) o
   where c.id = o.id and c.place is distinct from o.n;
  get diagnostics n = row_count;
  return n;
end $f$;
revoke all on function public.admin_order_courses(text[]) from public, anon;
grant execute on function public.admin_order_courses(text[]) to authenticated;

-- my_courses() sends each one's place; the app sorts them
do $do$
declare d text; n text;
begin
  select pg_get_functiondef('public.my_courses()'::regprocedure) into d;
  if position('''place''' in d) = 0 then
    n := replace(d, '''status'', c.status, ''kind'', ''official'',', '''status'', c.status, ''kind'', ''official'', ''place'', c.place,');
    if n = d then raise exception 'my_courses: nothing replaced'; end if;
    execute n;
  end if;
end $do$;
