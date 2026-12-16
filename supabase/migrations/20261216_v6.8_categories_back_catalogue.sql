-- playendgames+ v6.8 (16 December 2026, Rob's v6.8 list items 1 and 3)
--
-- 1. Five endgame categories (positions.endgame_category, from the pieces; pawns ignored):
--      pawn        no pieces besides kings and pawns
--      rook        rooks only
--      minor_piece bishops and knights only
--      rook_minor  at least one rook and at least one bishop or knight, no queen
--      queen       any position with a queen
--    'mixed_piece' goes: every position fits one of the five. endgame_category is a stored generated
--    column, so after the function changes its expression is set again, which recalculates every row
--    (no triggers fire). The gap filler (playendgames-tools src/mix.cjs) uses the same rules.
--
-- 2. The 2026 back-catalogue: the gap filler also fills the days of 2026 before the site's first daily
--    position (4 December 2026) with Provisional positions. admin_delete_position may now delete one of
--    those too (as long as nobody has played it), as well as days still to come; days from 4 December
--    up to today stay undeletable, as they were someone's daily position.

-- 1 ---------------------------------------------------------------------------------------------
create or replace function private.fen_endgame_category(fen text)
 returns text
 language sql
 immutable
 set search_path to ''
as $function$
  with c as (
    select private.fen_count(fen, 'Q') + private.fen_count(fen, 'q') as queens,
           private.fen_count(fen, 'R') + private.fen_count(fen, 'r') as rooks,
           private.fen_count(fen, 'B') + private.fen_count(fen, 'b')
             + private.fen_count(fen, 'N') + private.fen_count(fen, 'n') as minors
  )
  select case
    when queens > 0 then 'queen'
    when rooks > 0 and minors > 0 then 'rook_minor'
    when rooks > 0 then 'rook'
    when minors > 0 then 'minor_piece'
    else 'pawn'
  end
  from c
$function$;

alter table public.positions alter column endgame_category set expression as (private.fen_endgame_category(fen));

-- 2 ---------------------------------------------------------------------------------------------
create or replace function public.admin_delete_position(p_id text)
 returns void
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare r public.positions;
begin
  if not private.is_admin() then
    raise exception 'not_admin' using detail = 'Only admins can delete positions.';
  end if;
  select * into r from public.positions where id = p_id for update;
  if r.id is null or left(r.id, 1) not in ('D', 'T') then
    raise exception 'not_found' using detail = 'That position wasn’t found.';
  end if;
  -- v6.8: days before 4 December 2026 (the back-catalogue) were never anyone's daily position
  if r.daily_date is not null and r.daily_date <= public.puzzle_today() and r.daily_date >= date '2026-12-04' then
    raise exception 'already_played' using detail = 'This was already the daily position on '
      || to_char(r.daily_date, 'FMDay FMDD FMMonth YYYY') || ', so it can’t be deleted.';
  end if;
  if exists (select 1 from public.results x where x.position_id = r.id) then
    raise exception 'in_use' using detail = 'Someone has already played this position, so it can’t be deleted.';
  end if;
  update public.position_candidates set rejected = true where used_position_id = r.id;
  delete from public.positions where id = r.id;
end;
$function$;
