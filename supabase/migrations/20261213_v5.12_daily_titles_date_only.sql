-- v5.12: a daily position's title is just its date: "Fri 4 Dec 2026" (was "Daily endgame Fri 4 Dec 2026")
-- Applied to playendgames-live (xsxnqamuvterdsabmdyt) on 13 December 2026, with the v5.12 build.
-- The trigger private.positions_daily_title sets the title from this function, so new daily
-- positions get the short form; the update renames the existing ones.

create or replace function private.daily_title(d date) returns text
language sql stable set search_path = '' as $$
  select to_char(d, 'Dy FMDD Mon YYYY')
$$;

update public.positions set title = private.daily_title(daily_date)
where is_daily and daily_date is not null and title is distinct from private.daily_title(daily_date);
