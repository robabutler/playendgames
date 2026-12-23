-- playendgames+ v8.9 – tips up to 2,000 characters, and the list of past daily endgames
--
-- 1. positions.tip: 1,500 characters → 2,000. Only loosens a limit, so the version on live keeps working.
-- 2. past_dailies(): the Daily endgames screen (js/history.js), for anyone, signed in or not. Days before
--    today (UK time) and confirmed ones only: never today's, a coming day's or a provisional one. Signed
--    in, also your own tries there and how your last game ended. Never notes, tips or who made it. What
--    Free players may Play is decided in the app; a shared link to a past day opens for anyone, as now.
-- Applied to playendgames-uat on 23 December 2026. NOT YET APPLIED to playendgames-live: apply it before v8.9 goes live.

alter table public.positions drop constraint if exists positions_tip_check;
alter table public.positions add constraint positions_tip_check check (char_length(tip) <= 2000);

create or replace function public.past_dailies()
returns table (id text, day date, title text, fen text, level text, category text, tries integer, last_result text)
language sql
stable
security definer
set search_path = ''
as $$
  select p.id, p.daily_date, p.title, p.fen, p.difficulty::text, p.endgame_category::text,
         coalesce(t.tries, 0)::integer,
         case l.res when '1-0' then 'win' when '0-1' then 'loss' when '1/2-1/2' then 'draw' else t.best end
  from public.positions p
  left join lateral (
    select sum(r.tries) as tries, (array_agg(r.best_result::text order by r.updated_at desc))[1] as best
    from public.results r
    where r.user_id = (select auth.uid()) and r.position_id = p.id
  ) t on true
  left join lateral (
    select g ->> 'result' as res
    from public.results r
    cross join lateral jsonb_array_elements(case when jsonb_typeof(r.games) = 'array' then r.games else '[]'::jsonb end) g
    where r.user_id = (select auth.uid()) and r.position_id = p.id
    order by g ->> 'played_at' desc nulls last
    limit 1
  ) l on true
  where p.is_daily and p.status = 'confirmed' and p.daily_date < (select public.puzzle_today())
  order by p.daily_date desc
$$;
revoke execute on function public.past_dailies() from public;
grant execute on function public.past_dailies() to anon, authenticated;
