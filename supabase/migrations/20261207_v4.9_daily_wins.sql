-- playendgames+ v4.9 – daily wins for the streak screen's badge (Rob, 7 December 2026)
-- How many daily positions the signed-in player has won on their day, before p_before
-- (the app adds today's win itself, as it may not be saved yet). A win at any strength counts;
-- a day counts once. Never goes down: like parkrun's milestones, it isn't a streak.
-- security definer: players can't read past daily positions (Pro only), but this only gives
-- back a count of their own wins.
create or replace function public.my_daily_wins(p_before date default null)
returns integer
language sql
stable
security definer
set search_path to ''
as $$
  select count(distinct r.day)::integer
    from public.results r
    join public.positions p on p.id = r.position_id and p.daily_date = r.day
   where r.user_id = (select auth.uid())
     and r.wins > 0
     and (p_before is null or r.day < p_before)
$$;
revoke all on function public.my_daily_wins(date) from public, anon;
grant execute on function public.my_daily_wins(date) to authenticated;
