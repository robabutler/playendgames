-- playendgames+ v7.3 – "1 of 3 today" on the Recommended tile
-- A new read-only function (only adds, so live v7.2 keeps working): how many training positions the
-- player has played today, and how many more of their course are due today (reviews due and not yet
-- played today, plus new positions), so the app can show "n of N today" with N = min(3, played + left).
-- The 3-a-day cap and the course rules are the same as private.recommended().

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

revoke all on function public.my_recommended_count(date) from public, anon;
grant execute on function public.my_recommended_count(date) to authenticated, service_role;
