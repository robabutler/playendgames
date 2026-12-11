-- v4.29: daily positions are named by their date, e.g. "Daily endgame Friday 11 Dec 2026"
-- Applied to playendgames-live (xsxnqamuvterdsabmdyt) on 11 December 2026.
--
-- - A daily position (is_daily) with a date always gets the title "Daily endgame " + its date
--   (Day D Mon YYYY), whatever title is sent: on adding it, and whenever its date or title
--   changes (e.g. rescheduling, or the nightly gap filler scheduling it).
-- - A daily position without a date (not scheduled, e.g. "too easy") keeps a title made from its
--   pieces. If one loses its date, its date title goes back to the pieces.
-- - Positions players set up (U) are unchanged.
-- - Every existing dated daily position is renamed now (85 at the time). This doesn't change any
--   difficulty: positions_calc_difficulty runs on the update but every one already matched its rating.
-- The trigger is named so it runs before positions_default_title (triggers run in name order).

create or replace function private.daily_title(d date) returns text
language sql stable set search_path = '' as $$
  select 'Daily endgame ' || to_char(d, 'FMDay FMDD Mon YYYY')
$$;

create or replace function private.positions_daily_title() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.is_daily and new.daily_date is not null then
    new.title := private.daily_title(new.daily_date);
  elsif tg_op = 'UPDATE' and new.is_daily and new.daily_date is null and old.daily_date is not null
        and new.title = private.daily_title(old.daily_date) then
    new.title := private.fen_title(new.fen);   -- unscheduled: back to a title from the pieces
  end if;
  return new;
end;
$$;

drop trigger if exists positions_daily_title on public.positions;
create trigger positions_daily_title before insert or update of daily_date, title, is_daily on public.positions
  for each row execute function private.positions_daily_title();

update public.positions set title = private.daily_title(daily_date)
where is_daily and daily_date is not null and title is distinct from private.daily_title(daily_date);
