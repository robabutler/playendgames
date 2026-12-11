-- v4.29: the day in a daily position's title is three letters: "Daily endgame Fri 11 Dec 2026"
-- Applied to playendgames-live (xsxnqamuvterdsabmdyt) on 11 December 2026, after 20261211_v4.29_daily_titles.sql.

create or replace function private.daily_title(d date) returns text
language sql stable set search_path = '' as $$
  select 'Daily endgame ' || to_char(d, 'Dy FMDD Mon YYYY')
$$;

update public.positions set title = private.daily_title(daily_date)
where is_daily and daily_date is not null and title is distinct from private.daily_title(daily_date);
